package mpc

import (
	"encoding/json"
	"errors"
	"fmt"
	"sync"

	"github.com/KarpelesLab/tss-lib/v2/tss"
)

// relay carries protocol messages between parties the way the app's server
// will: every message is turned into bytes, its sender is checked against
// the link it arrived on, and only then is it handed to the recipient. No
// party ever touches another party's state; bytes are all that cross.
//
// In this package all parties run in one process so the protocol can be
// tested end to end. In production each party runs in its own place
// (the user's device, the app's server, the backup) and the same bytes
// travel over the network.
type relay struct {
	links []*link // indexed by tss party index

	mu       sync.Mutex
	messages int
	bytes    int
}

func newRelay(ids tss.SortedPartyIDs) *relay {
	r := &relay{links: make([]*link, len(ids))}
	for i, id := range ids {
		r.links[i] = newLink(r, id)
	}
	return r
}

func (r *relay) close() {
	for _, l := range r.links {
		l.close()
	}
}

// send moves one outbound message from link `from` to its recipients.
func (r *relay) send(from *link, msg *tss.JsonMessage) error {
	// A party may only speak for itself.
	if msg.From == nil || msg.From.KeyInt().Cmp(from.id.KeyInt()) != 0 {
		return errors.New("mpc: message claims a sender other than the link it came from")
	}
	wire, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("mpc: encode %s: %w", msg.Type, err)
	}
	var targets []*link
	if msg.To != nil {
		if msg.To.Index < 0 || msg.To.Index >= len(r.links) {
			return fmt.Errorf("mpc: message %s to unknown party", msg.Type)
		}
		targets = []*link{r.links[msg.To.Index]}
	} else {
		for _, l := range r.links {
			if l != from {
				targets = append(targets, l)
			}
		}
	}
	r.mu.Lock()
	r.messages += len(targets)
	r.bytes += len(wire) * len(targets)
	r.mu.Unlock()
	for _, t := range targets {
		t.enqueue(wire)
	}
	return nil
}

func (r *relay) stats() (messages, bytes int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.messages, r.bytes
}

// link is one party's connection to the relay. It implements
// tss.MessageBroker for that party: outbound messages go to the relay,
// inbound bytes are decoded and handed to the handler registered for
// their type, or held until the party registers one.
type link struct {
	send func(from *link, msg *tss.JsonMessage) error // to the relay or a Run
	id   *tss.PartyID

	mu       sync.Mutex
	cond     *sync.Cond
	inbox    [][]byte
	closed   bool
	handlers map[string]tss.MessageReceiver
	pending  map[string][]*tss.JsonMessage
	errs     chan error
}

func newLink(r *relay, id *tss.PartyID) *link {
	return newLinkTo(r.send, id)
}

func newLinkTo(send func(*link, *tss.JsonMessage) error, id *tss.PartyID) *link {
	l := &link{
		send:     send,
		id:       id,
		handlers: map[string]tss.MessageReceiver{},
		pending:  map[string][]*tss.JsonMessage{},
		errs:     make(chan error, 1),
	}
	l.cond = sync.NewCond(&l.mu)
	go l.run()
	return l
}

func (l *link) enqueue(wire []byte) {
	l.mu.Lock()
	l.inbox = append(l.inbox, wire)
	l.mu.Unlock()
	l.cond.Signal()
}

func (l *link) close() {
	l.mu.Lock()
	l.closed = true
	l.mu.Unlock()
	l.cond.Broadcast()
}

func (l *link) fail(err error) {
	select {
	case l.errs <- err:
	default:
	}
}

// run delivers inbound messages one at a time, in arrival order.
func (l *link) run() {
	for {
		l.mu.Lock()
		for len(l.inbox) == 0 && !l.closed {
			l.cond.Wait()
		}
		if l.closed {
			l.mu.Unlock()
			return
		}
		wire := l.inbox[0]
		l.inbox = l.inbox[1:]
		l.mu.Unlock()

		var msg tss.JsonMessage
		if err := json.Unmarshal(wire, &msg); err != nil {
			l.fail(fmt.Errorf("mpc: decode message: %w", err))
			continue
		}
		l.deliver(&msg)
	}
}

func (l *link) deliver(msg *tss.JsonMessage) {
	l.mu.Lock()
	h, ok := l.handlers[msg.Type]
	if !ok {
		l.pending[msg.Type] = append(l.pending[msg.Type], msg)
		l.mu.Unlock()
		return
	}
	l.mu.Unlock()
	if err := h.Receive(msg); err != nil {
		l.fail(fmt.Errorf("mpc: %s from %s: %w", msg.Type, msg.From.Moniker, err))
	}
}

// Connect implements tss.MessageBroker.
func (l *link) Connect(typ string, dest tss.MessageReceiver) {
	l.mu.Lock()
	l.handlers[typ] = dest
	queued := l.pending[typ]
	delete(l.pending, typ)
	l.mu.Unlock()
	for _, msg := range queued {
		if err := dest.Receive(msg); err != nil {
			l.fail(fmt.Errorf("mpc: %s from %s: %w", msg.Type, msg.From.Moniker, err))
		}
	}
}

// Receive implements tss.MessageReceiver. The party calls it with its own
// outbound messages.
func (l *link) Receive(msg *tss.JsonMessage) error {
	if msg.From != nil && msg.From.KeyInt().Cmp(l.id.KeyInt()) == 0 {
		return l.send(l, msg)
	}
	return errors.New("mpc: inbound messages arrive through the relay only")
}
