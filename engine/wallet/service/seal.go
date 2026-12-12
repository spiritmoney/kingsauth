package service

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"strings"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
)

// App shares are sealed with AES-256-GCM (see seal in runs.go for the
// format). The key comes from the wallet key only, never the app secret,
// so a leaked app secret alone does not open a share. The additional data
// ties each sealed share to its wallet, user, chain and address: a share
// copied onto another row does not open.
//
// Rotating the wallet key: set the new key as KINGSAUTH_WALLET_KEY and the
// old one as KINGSAUTH_WALLET_KEY_PREVIOUS. A share sealed with the old key
// is sealed again with the new one the next time it is used, and Rotate
// (`npx kingsauth rotate-wallet-key`) does all of them at once.

const sealPrefix = "v1:"

// deriveKey turns the wallet key into a separate AES-256 key per purpose.
func deriveKey(walletKey, purpose string) []byte {
	m := hmac.New(sha256.New, []byte(walletKey))
	m.Write([]byte(purpose))
	return m.Sum(nil)
}

func sealAAD(walletID, userID, chain, address string) []byte {
	return []byte("kingsauth wallet v1\x00" + walletID + "\x00" + userID + "\x00" + chain + "\x00" + strings.ToLower(address))
}

func (s *Service) sealShare(share *mpc.Share, walletID, userID, chain, address string) (string, error) {
	plain, err := share.MarshalBinary()
	if err != nil {
		return "", err
	}
	defer clear(plain)
	return s.seal(purposeShare, plain, sealAAD(walletID, userID, chain, address))
}

// openShare opens a wallet's app share. One sealed with an older key is
// sealed again with the current key, in place.
func (s *Service) openShare(ctx context.Context, w hostapi.Row) (*mpc.Share, error) {
	share, stale, err := s.openShareOnly(w)
	if err != nil {
		return nil, err
	}
	if stale {
		if _, err := s.reseal(ctx, w, share); err != nil {
			s.host.Log("warn", "could not seal a wallet share with the new wallet key", map[string]any{"wallet": w["id"], "error": err.Error()})
		}
	}
	return share, nil
}

func (s *Service) openShareOnly(w hostapi.Row) (*mpc.Share, bool, error) {
	aad := sealAAD(rowString(w, "id"), rowString(w, "userId"), rowString(w, "chain"), rowString(w, "address"))
	plain, stale, err := s.open(purposeShare, rowString(w, "appShare"), aad)
	if err != nil {
		return nil, false, err
	}
	defer clear(plain)
	share, err := mpc.UnmarshalShare(plain)
	if err != nil {
		return nil, false, err
	}
	if share.Party() != mpc.App || !strings.EqualFold(evmAddress(share), rowString(w, "address")) {
		return nil, false, errors.New("wallet: stored app share does not match its wallet")
	}
	return share, stale, nil
}

// reseal writes the share sealed with the current key, only if the row
// still holds what was read (a recovery may have replaced it meanwhile).
func (s *Service) reseal(ctx context.Context, w hostapi.Row, share *mpc.Share) (bool, error) {
	sealed, err := s.sealShare(share, rowString(w, "id"), rowString(w, "userId"), rowString(w, "chain"), rowString(w, "address"))
	if err != nil {
		return false, err
	}
	_, err = s.host.Store().Update(ctx, "wallet", hostapi.Where{"id": w["id"], "appShare": w["appShare"]}, hostapi.Row{"appShare": sealed})
	if errors.Is(err, hostapi.ErrNotFound) {
		return false, nil
	}
	return err == nil, err
}

// RotateReport says what Rotate did.
type RotateReport struct {
	Wallets  int `json:"wallets"`
	Sessions int `json:"sessions"` // session keys still alive
	Resealed int `json:"resealed"`
	Current  int `json:"current"`
	// Failed counts shares that open with neither key. They are left as
	// they are; their ids are logged.
	Failed int `json:"failed"`
}

// Rotate seals every app share that is not yet under the current wallet
// key again. Safe to run more than once and alongside live traffic.
func (s *Service) Rotate(ctx context.Context) (RotateReport, error) {
	var rep RotateReport
	for offset := 0; ; offset += hostapi.MaxPage {
		rows, err := s.host.Store().FindMany(ctx, "wallet", hostapi.Query{Limit: hostapi.MaxPage, Offset: offset})
		if err != nil {
			return rep, err
		}
		for _, w := range rows {
			rep.Wallets++
			share, stale, err := s.openShareOnly(w)
			if err != nil {
				rep.Failed++
				s.host.Log("error", "wallet share opens with neither wallet key", map[string]any{"wallet": w["id"]})
				continue
			}
			if !stale {
				rep.Current++
				continue
			}
			if ok, err := s.reseal(ctx, w, share); err != nil {
				return rep, err
			} else if ok {
				rep.Resealed++
			} else {
				rep.Current++ // changed meanwhile, so sealed with the current key
			}
		}
		if len(rows) < hostapi.MaxPage {
			break
		}
	}
	// Session keys, while they live.
	for offset := 0; ; offset += hostapi.MaxPage {
		rows, err := s.host.Store().FindMany(ctx, sessionModel, hostapi.Query{Limit: hostapi.MaxPage, Offset: offset})
		if err != nil {
			return rep, err
		}
		for _, r := range rows {
			if r["sealedKey"] == nil {
				continue
			}
			rep.Sessions++
			plain, stale, err := s.open(purposeSession, rowString(r, "sealedKey"), sessionAAD(rowString(r, "id"), rowString(r, "walletId"), rowString(r, "delegate")))
			if err != nil {
				rep.Failed++
				s.host.Log("error", "session key opens with neither wallet key", map[string]any{"session": r["id"]})
				continue
			}
			if stale && s.resealSession(ctx, r, plain) {
				rep.Resealed++
			} else {
				rep.Current++
			}
			clear(plain)
		}
		if len(rows) < hostapi.MaxPage {
			return rep, nil
		}
	}
}

func newGCM(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
