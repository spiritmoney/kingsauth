//go:build enterprise

package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/xml"
	"errors"
	"io"
	"sort"
	"strings"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// The small piece of XML that SAML needs, and nothing more: a strict
// parser that refuses anything unusual, exclusive canonicalization (the
// only kind accepted), and XML signature checks that answer only for the
// element that was signed. Signature maths is done by the host.

const (
	nsDS    = "http://www.w3.org/2000/09/xmldsig#"
	nsSAML  = "urn:oasis:names:tc:SAML:2.0:assertion"
	nsSAMLP = "urn:oasis:names:tc:SAML:2.0:protocol"
	nsXML   = "http://www.w3.org/XML/1998/namespace"
	nsExc   = "http://www.w3.org/2001/10/xml-exc-c14n#"

	algExcC14N   = "http://www.w3.org/2001/10/xml-exc-c14n#"
	algEnveloped = "http://www.w3.org/2000/09/xmldsig#enveloped-signature"
	algRSASHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"
	algSHA256    = "http://www.w3.org/2001/04/xmlenc#sha256"

	maxXMLBytes = 512 * 1024
	maxXMLNodes = 20000
	maxXMLDepth = 64
)

type xattr struct {
	prefix, space, local, value string
}

// xitem is one piece of an element's content, in document order: text, or
// a child element.
type xitem struct {
	text string
	el   *xnode
}

type xnode struct {
	prefix, space, local string
	attrs                []xattr
	decls                [][2]string // prefix, uri as written on this element
	scope                map[string]string
	items                []xitem
	children             []*xnode
	parent               *xnode
}

func (n *xnode) attr(local string) string {
	for _, a := range n.attrs {
		if a.space == "" && a.local == local {
			return a.value
		}
	}
	return ""
}

func (n *xnode) is(space, local string) bool { return n.space == space && n.local == local }

// text is the text directly inside n.
func (n *xnode) text() string {
	var b strings.Builder
	for _, it := range n.items {
		b.WriteString(it.text)
	}
	return strings.TrimSpace(b.String())
}

// kids returns the direct children with this name.
func (n *xnode) kids(space, local string) []*xnode {
	var out []*xnode
	for _, c := range n.children {
		if c.is(space, local) {
			out = append(out, c)
		}
	}
	return out
}

// kid returns the one direct child with this name, or nil when there is
// none or more than one.
func (n *xnode) kid(space, local string) *xnode {
	if k := n.kids(space, local); len(k) == 1 {
		return k[0]
	}
	return nil
}

func (n *xnode) walk(f func(*xnode)) {
	f(n)
	for _, c := range n.children {
		c.walk(f)
	}
}

var errXML = errors.New("the XML is not acceptable")

// parseXML reads a document. It refuses doctypes (so no entities and no
// external references), processing instructions inside the document,
// unknown prefixes and anything very large or deep.
func parseXML(data []byte) (*xnode, error) {
	if len(data) == 0 || len(data) > maxXMLBytes {
		return nil, errXML
	}
	d := xml.NewDecoder(bytes.NewReader(data))
	d.Strict = true
	var root, cur *xnode
	count, depth := 0, 0
	for {
		tok, err := d.RawToken()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errXML
		}
		switch t := tok.(type) {
		case xml.Directive:
			return nil, errXML
		case xml.ProcInst:
			if root != nil || t.Target != "xml" {
				return nil, errXML
			}
		case xml.Comment:
			// Comments are not part of the canonical form we accept.
		case xml.StartElement:
			if count++; count > maxXMLNodes {
				return nil, errXML
			}
			if cur == nil && root != nil {
				return nil, errXML // a second root
			}
			if depth++; depth > maxXMLDepth {
				return nil, errXML
			}
			n := &xnode{prefix: t.Name.Space, local: t.Name.Local, parent: cur}
			scope := map[string]string{}
			if cur != nil {
				for k, v := range cur.scope {
					scope[k] = v
				}
			}
			for _, a := range t.Attr {
				switch {
				case a.Name.Space == "xmlns":
					n.decls = append(n.decls, [2]string{a.Name.Local, a.Value})
				case a.Name.Space == "" && a.Name.Local == "xmlns":
					n.decls = append(n.decls, [2]string{"", a.Value})
				}
			}
			for _, dc := range n.decls {
				if dc[1] == "" && dc[0] != "" {
					return nil, errXML
				}
				scope[dc[0]] = dc[1]
			}
			n.scope = scope
			resolve := func(prefix string, isAttr bool) (string, bool) {
				if prefix == "xml" {
					return nsXML, true
				}
				if prefix == "" {
					if isAttr {
						return "", true
					}
					return scope[""], true
				}
				u, ok := scope[prefix]
				return u, ok
			}
			var ok bool
			if n.space, ok = resolve(n.prefix, false); !ok {
				return nil, errXML
			}
			seen := map[[2]string]bool{}
			for _, a := range t.Attr {
				if a.Name.Space == "xmlns" || (a.Name.Space == "" && a.Name.Local == "xmlns") {
					continue
				}
				x := xattr{prefix: a.Name.Space, local: a.Name.Local, value: a.Value}
				if x.space, ok = resolve(a.Name.Space, true); !ok {
					return nil, errXML
				}
				k := [2]string{x.space, x.local}
				if seen[k] {
					return nil, errXML
				}
				seen[k] = true
				n.attrs = append(n.attrs, x)
			}
			if cur != nil {
				cur.children = append(cur.children, n)
				cur.items = append(cur.items, xitem{el: n})
			} else {
				root = n
			}
			cur = n
		case xml.EndElement:
			if cur == nil || cur.prefix != t.Name.Space || cur.local != t.Name.Local {
				return nil, errXML
			}
			cur = cur.parent
			depth--
		case xml.CharData:
			if cur == nil {
				if len(bytes.TrimSpace(t)) > 0 {
					return nil, errXML
				}
				continue
			}
			if k := len(cur.items); k > 0 && cur.items[k-1].el == nil {
				cur.items[k-1].text += string(t)
			} else {
				cur.items = append(cur.items, xitem{text: string(t)})
			}
		}
	}
	if root == nil || cur != nil {
		return nil, errXML
	}
	return root, nil
}

// ----- Exclusive canonicalization (xml-exc-c14n, without comments) -----

// canonicalize writes n and everything below it. skip is left out (the
// signature itself, for the enveloped-signature transform). inclusive are
// prefixes always treated as used ("#default" for the default namespace).
func canonicalize(n, skip *xnode, inclusive []string) []byte {
	var b bytes.Buffer
	c14n(&b, n, skip, inclusive, map[string]string{})
	return b.Bytes()
}

func c14n(b *bytes.Buffer, n, skip *xnode, inclusive []string, rendered map[string]string) {
	used := map[string]bool{n.prefix: true}
	for _, a := range n.attrs {
		if a.prefix != "" && a.prefix != "xml" {
			used[a.prefix] = true
		}
	}
	for _, p := range inclusive {
		if p == "#default" {
			p = ""
		}
		used[p] = true
	}
	prefixes := make([]string, 0, len(used))
	for p := range used {
		prefixes = append(prefixes, p)
	}
	sort.Strings(prefixes)
	out := make(map[string]string, len(rendered)+len(prefixes))
	for k, v := range rendered {
		out[k] = v
	}
	b.WriteByte('<')
	if n.prefix != "" {
		b.WriteString(n.prefix + ":")
	}
	b.WriteString(n.local)
	for _, p := range prefixes {
		uri, declared := n.scope[p]
		prev, had := rendered[p]
		if p == "" {
			if uri == prev { // an absent default is the empty one
				continue
			}
			b.WriteString(` xmlns="` + escAttr(uri) + `"`)
		} else {
			if !declared || (had && prev == uri) {
				continue
			}
			b.WriteString(` xmlns:` + p + `="` + escAttr(uri) + `"`)
		}
		out[p] = uri
	}
	attrs := append([]xattr(nil), n.attrs...)
	sort.Slice(attrs, func(i, j int) bool {
		if attrs[i].space != attrs[j].space {
			return attrs[i].space < attrs[j].space
		}
		return attrs[i].local < attrs[j].local
	})
	for _, a := range attrs {
		b.WriteByte(' ')
		if a.prefix != "" {
			b.WriteString(a.prefix + ":")
		}
		b.WriteString(a.local + `="` + escAttr(a.value) + `"`)
	}
	b.WriteByte('>')
	for _, it := range n.items {
		switch {
		case it.el == nil:
			b.WriteString(escText(it.text))
		case it.el != skip:
			c14n(b, it.el, skip, inclusive, out)
		}
	}
	b.WriteString("</")
	if n.prefix != "" {
		b.WriteString(n.prefix + ":")
	}
	b.WriteString(n.local + ">")
}

var (
	textEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "\r", "&#xD;")
	attrEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", `"`, "&quot;", "\t", "&#x9;", "\n", "&#xA;", "\r", "&#xD;")
)

func escText(s string) string { return textEscaper.Replace(s) }
func escAttr(s string) string { return attrEscaper.Replace(s) }

// ----- XML signatures -----

var (
	errSigMissing = errors.New("the element is not signed")
	errSigBad     = errors.New("the signature is not valid")
)

// verifySigned checks the enveloped signature on el: exactly one
// ds:Signature that is a direct child of el, with exclusive
// canonicalization, RSA-SHA256, SHA-256, and one reference that names el
// itself. Only keys from the configuration (RSAPublicKey DER) are tried;
// keys inside the document are never read. Every ID in the document must
// be unique, so the reference can only mean el. Nothing outside el may be
// trusted after this returns nil.
func verifySigned(ctx context.Context, sigs hostapi.Signatures, doc, el *xnode, keys [][]byte) error {
	sig := el.kid(nsDS, "Signature")
	if sig == nil {
		return errSigMissing
	}
	id := el.attr("ID")
	if id == "" {
		return errSigBad
	}
	seen := map[string]bool{}
	dup := false
	doc.walk(func(n *xnode) {
		for _, a := range n.attrs {
			if a.space == "" && (a.local == "ID" || a.local == "Id" || a.local == "id") {
				if seen[a.value] {
					dup = true
				}
				seen[a.value] = true
			}
		}
	})
	if dup {
		return errSigBad
	}
	info := sig.kid(nsDS, "SignedInfo")
	valueEl := sig.kid(nsDS, "SignatureValue")
	if info == nil || valueEl == nil {
		return errSigBad
	}
	cm := info.kid(nsDS, "CanonicalizationMethod")
	if cm == nil || cm.attr("Algorithm") != algExcC14N || (len(cm.children) > 0 && !onlyInclusive(cm)) {
		return errSigBad
	}
	if m := info.kid(nsDS, "SignatureMethod"); m == nil || m.attr("Algorithm") != algRSASHA256 {
		return errSigBad
	}
	refs := info.kids(nsDS, "Reference")
	if len(refs) != 1 {
		return errSigBad
	}
	ref := refs[0]
	if ref.attr("URI") != "#"+id || ref.attr("Type") != "" {
		return errSigBad
	}
	if m := ref.kid(nsDS, "DigestMethod"); m == nil || m.attr("Algorithm") != algSHA256 {
		return errSigBad
	}
	want, err := b64(ref.kid(nsDS, "DigestValue"))
	if err != nil || len(want) != sha256.Size {
		return errSigBad
	}
	enveloped := false
	var inclusive []string
	if ts := ref.kid(nsDS, "Transforms"); ts != nil {
		for _, t := range ts.kids(nsDS, "Transform") {
			switch t.attr("Algorithm") {
			case algEnveloped:
				enveloped = true
			case algExcC14N:
				if len(t.children) > 0 {
					if !onlyInclusive(t) {
						return errSigBad
					}
					inclusive = strings.Fields(t.children[0].attr("PrefixList"))
				}
			default:
				return errSigBad
			}
		}
	}
	if !enveloped {
		return errSigBad
	}
	got := sha256.Sum256(canonicalize(el, sig, inclusive))
	if subtle.ConstantTimeCompare(got[:], want) != 1 {
		return errSigBad
	}
	var infoInclusive []string
	if len(cm.children) > 0 {
		infoInclusive = strings.Fields(cm.children[0].attr("PrefixList"))
	}
	raw, err := b64(valueEl)
	if err != nil {
		return errSigBad
	}
	signed := canonicalize(info, nil, infoInclusive)
	for _, k := range keys {
		if ok, err := sigs.Verify(ctx, hostapi.AlgRS256, k, signed, raw); err == nil && ok {
			return nil
		}
	}
	return errSigBad
}

func onlyInclusive(n *xnode) bool {
	return len(n.children) == 1 && n.children[0].is(nsExc, "InclusiveNamespaces")
}

func b64(n *xnode) ([]byte, error) {
	if n == nil || len(n.children) > 0 {
		return nil, errXML
	}
	s := strings.Map(func(r rune) rune {
		if r == ' ' || r == '\n' || r == '\r' || r == '\t' {
			return -1
		}
		return r
	}, n.text())
	return base64.StdEncoding.DecodeString(s)
}
