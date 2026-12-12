// Copyright © 2019 Binance
//
// This file is part of Binance. The full Binance copyright notice, including
// terms governing use, modification, and redistribution, is contained in the
// file LICENSE at the root of the source code distribution tree.

package tss

// KingsAuth change: the protobuf message wrapper (message.pb.go, wire.go)
// is removed. The DKLs23 protocol used here exchanges JSON messages
// (json.go) and never builds protobuf ones, so only the interfaces the
// party and round code refer to are kept, without protobuf.

type (
	// Message describes the interface of the TSS Message for all protocols
	Message interface {
		Type() string
		GetTo() []*PartyID
		GetFrom() *PartyID
		IsBroadcast() bool
		IsToOldCommittee() bool
		IsToOldAndNewCommittees() bool
		String() string
	}

	// ParsedMessage represents a message with validated content
	ParsedMessage interface {
		Message
		Content() MessageContent
		ValidateBasic() bool
	}

	// MessageContent represents message content with validation logic
	MessageContent interface {
		ValidateBasic() bool
	}

	// MessageRouting holds the full routing information for the message, consumed by the transport
	MessageRouting struct {
		From                    *PartyID
		To                      []*PartyID
		IsBroadcast             bool
		IsToOldCommittee        bool
		IsToOldAndNewCommittees bool
	}
)

// MessageWrapper_PartyID identifies a participant. KingsAuth change: a
// plain struct in place of the generated protobuf type, with the same JSON
// field names, so saved keys read and write exactly as before.
type MessageWrapper_PartyID struct {
	Id      string `json:"id,omitempty"`
	Moniker string `json:"moniker,omitempty"`
	Key     []byte `json:"key,omitempty"`
}

func (x *MessageWrapper_PartyID) GetId() string {
	if x != nil {
		return x.Id
	}
	return ""
}

func (x *MessageWrapper_PartyID) GetMoniker() string {
	if x != nil {
		return x.Moniker
	}
	return ""
}

func (x *MessageWrapper_PartyID) GetKey() []byte {
	if x != nil {
		return x.Key
	}
	return nil
}
