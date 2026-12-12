package service

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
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

func deriveSealKey(walletKey string) []byte {
	m := hmac.New(sha256.New, []byte(walletKey))
	m.Write([]byte("kingsauth wallet app share v1"))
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
	gcm, err := newGCM(s.sealKey)
	if err != nil {
		return "", err
	}
	nonce, err := s.host.RandomBytes(gcm.NonceSize())
	if err != nil {
		return "", err
	}
	out := gcm.Seal(nonce, nonce, plain, sealAAD(walletID, userID, chain, address))
	return sealPrefix + base64.StdEncoding.EncodeToString(out), nil
}

func (s *Service) openShare(w hostapi.Row) (*mpc.Share, error) {
	raw, ok := strings.CutPrefix(rowString(w, "appShare"), sealPrefix)
	if !ok {
		return nil, errors.New("wallet: app share is in an unknown format")
	}
	b, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, err
	}
	gcm, err := newGCM(s.sealKey)
	if err != nil {
		return nil, err
	}
	if len(b) < gcm.NonceSize() {
		return nil, errors.New("wallet: app share is too short")
	}
	aad := sealAAD(rowString(w, "id"), rowString(w, "userId"), rowString(w, "chain"), rowString(w, "address"))
	plain, err := gcm.Open(nil, b[:gcm.NonceSize()], b[gcm.NonceSize():], aad)
	if err != nil {
		return nil, errors.New("wallet: the app share does not open with this KINGSAUTH_WALLET_KEY")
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
