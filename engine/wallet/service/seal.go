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

// App shares are stored as "v1:" + base64(nonce || AES-256-GCM sealed
// share). The key comes from the wallet key only, never the app secret,
// so a leaked app secret alone does not open a share. The additional data
// ties each sealed share to its wallet, user, chain and address: a share
// copied onto another row does not open.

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

func (s *Service) openShare(_ context.Context, w hostapi.Row) (*mpc.Share, error) {
	aad := sealAAD(rowString(w, "id"), rowString(w, "userId"), rowString(w, "chain"), rowString(w, "address"))
	plain, err := s.open(purposeShare, rowString(w, "appShare"), aad)
	if err != nil {
		return nil, err
	}
	defer clear(plain)
	share, err := mpc.UnmarshalShare(plain)
	if err != nil {
		return nil, err
	}
	if share.Party() != mpc.App || !strings.EqualFold(evmAddress(share), rowString(w, "address")) {
		return nil, errors.New("wallet: stored app share does not match its wallet")
	}
	return share, nil
}

func newGCM(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
