package contacts

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
)

// SecretBox encrypts small secrets (an app password) with AES-256-GCM under a key derived
// from a server secret. Format `v1.<iv>.<tag>.<ciphertext>`, base64url, the same as
// createSecretBox in packages/core, so either side opens what the other sealed.
type SecretBox struct{ aead cipher.AEAD }

var b64 = base64.RawURLEncoding

// NewSecretBox derives the key; the server secret must be at least 16 characters.
func NewSecretBox(serverSecret string) (*SecretBox, error) {
	if len(serverSecret) < 16 {
		return nil, errors.New("server secret is too short")
	}
	key, err := hkdf.Key(sha256.New, []byte(serverSecret), []byte("recall"), "credentials-v1", 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &SecretBox{aead: aead}, nil
}

// Seal encrypts plain with a fresh nonce.
func (b *SecretBox) Seal(plain string) string {
	iv := make([]byte, 12)
	_, _ = rand.Read(iv)
	out := b.aead.Seal(nil, iv, []byte(plain), nil)
	data, tag := out[:len(out)-16], out[len(out)-16:]
	return strings.Join([]string{"v1", b64.EncodeToString(iv), b64.EncodeToString(tag), b64.EncodeToString(data)}, ".")
}

// Open decrypts what Seal (Go or Node) produced.
func (b *SecretBox) Open(sealed string) (string, error) {
	parts := strings.Split(sealed, ".")
	if len(parts) != 4 || parts[0] != "v1" || parts[1] == "" || parts[2] == "" {
		return "", errors.New("unknown secret format")
	}
	iv, err1 := b64.DecodeString(parts[1])
	tag, err2 := b64.DecodeString(parts[2])
	data, err3 := b64.DecodeString(parts[3])
	if err := errors.Join(err1, err2, err3); err != nil || len(iv) != 12 {
		return "", errors.New("unknown secret format")
	}
	plain, err := b.aead.Open(nil, iv, append(data, tag...), nil)
	if err != nil {
		return "", errors.New("secret does not open with this key")
	}
	return string(plain), nil
}
