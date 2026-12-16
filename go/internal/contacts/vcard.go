// Package contacts reads iCloud address books over CardDAV and turns their vCards into
// contacts. It mirrors packages/core/src/vcard.ts, contacts.ts and secret-box.ts.
package contacts

import (
	"regexp"
	"strings"
)

// Related is a related name on a card: "Bobur is this person's «brother»".
type Related struct {
	Name  string
	Label string
}

// Card is a contact or a contact group, as much of a vCard as Recall uses.
type Card struct {
	UID   string
	Group bool
	Name  string
	Org   string
	Note  string
	// Birthday is "YYYY-MM-DD", or "--MM-DD" when the year is unknown.
	Birthday string
	Related  []Related
	// Members are the UIDs of a group's cards.
	Members []string
}

type prop struct {
	group, name, params, value string
}

var (
	appleLabel  = regexp.MustCompile(`^_\$!<(.+)>!\$_$`)
	fullBirth   = regexp.MustCompile(`^(\d{4})-?(\d{2})-?(\d{2})`)
	noYearBirth = regexp.MustCompile(`^--(\d{2})-?(\d{2})`)
	typeParam   = regexp.MustCompile(`(?i)TYPE=([^;]+)`)
	escNewline  = regexp.MustCompile(`\\[nN]`)
	escChar     = regexp.MustCompile(`\\([,;\\])`)
)

func unescape(v string) string {
	v = escNewline.ReplaceAllString(v, "\n")
	return strings.TrimSpace(escChar.ReplaceAllString(v, "$1"))
}

// CleanLabel turns Apple's built-in `_$!<Brother>!$_` into "Brother".
func CleanLabel(raw string) string {
	if m := appleLabel.FindStringSubmatch(raw); m != nil {
		return strings.TrimSpace(m[1])
	}
	return strings.TrimSpace(raw)
}

func parseBirthday(v string) string {
	v = strings.TrimSpace(v)
	if m := fullBirth.FindStringSubmatch(v); m != nil {
		if m[1] == "1604" { // Apple's "no year"
			return "--" + m[2] + "-" + m[3]
		}
		return m[1] + "-" + m[2] + "-" + m[3]
	}
	if m := noYearBirth.FindStringSubmatch(v); m != nil {
		return "--" + m[1] + "-" + m[2]
	}
	return ""
}

// ParseVCard reads one vCard (3.0 or 4.0, Apple flavour); ok is false without a UID or a name.
func ParseVCard(text string) (Card, bool) {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.NewReplacer("\n ", "", "\n\t", "").Replace(text)
	var props []prop
	for _, line := range strings.Split(text, "\n") {
		colon := strings.IndexByte(line, ':')
		if line == "" || colon < 0 {
			continue
		}
		head := strings.Split(line[:colon], ";")
		p := prop{name: head[0], params: strings.Join(head[1:], ";"), value: line[colon+1:]}
		if dot := strings.IndexByte(p.name, '.'); dot >= 0 {
			p.group, p.name = p.name[:dot], p.name[dot+1:]
		}
		p.name = strings.ToUpper(p.name)
		props = append(props, p)
	}
	get := func(name string) (string, bool) {
		for _, p := range props {
			if p.name == name {
				return p.value, true
			}
		}
		return "", false
	}
	value := func(name string) string { v, _ := get(name); return v }

	var c Card
	c.UID = strings.TrimSpace(value("UID"))
	c.Group = strings.EqualFold(value("X-ADDRESSBOOKSERVER-KIND"), "group") || strings.EqualFold(value("KIND"), "group")
	fromN := ""
	if n, ok := get("N"); ok {
		parts := strings.Split(n, ";")
		at := func(i int) string {
			if i < len(parts) {
				return unescape(parts[i])
			}
			return ""
		}
		var kept []string
		for _, s := range []string{at(1), at(2), at(0)} {
			if s != "" {
				kept = append(kept, s)
			}
		}
		fromN = strings.Join(kept, " ")
	}
	if org, ok := get("ORG"); ok {
		c.Org = unescape(strings.Split(org, ";")[0])
	}
	c.Name = unescape(value("FN"))
	if c.Name == "" {
		c.Name = fromN
	}
	if c.Name == "" {
		c.Name = c.Org
	}
	if c.UID == "" || c.Name == "" {
		return Card{}, false
	}
	for _, p := range props {
		var r Related
		switch {
		case p.name == "X-ABRELATEDNAMES":
			label := ""
			if p.group != "" {
				for _, q := range props {
					if q.group == p.group && q.name == "X-ABLABEL" {
						label = q.value
						break
					}
				}
			}
			r = Related{Name: unescape(p.value), Label: CleanLabel(label)}
		case p.name == "RELATED" && strings.Contains(strings.ToUpper(p.params), "VALUE=TEXT"):
			t := ""
			if m := typeParam.FindStringSubmatch(p.params); m != nil {
				t = strings.ToLower(m[1])
			}
			r = Related{Name: unescape(p.value), Label: t}
		case p.name == "X-ADDRESSBOOKSERVER-MEMBER" || p.name == "MEMBER":
			v := strings.TrimSpace(p.value)
			if len(v) >= 9 && strings.EqualFold(v[:9], "urn:uuid:") {
				v = strings.TrimSpace(v[9:])
			}
			c.Members = append(c.Members, v)
			continue
		default:
			continue
		}
		if r.Name != "" {
			c.Related = append(c.Related, r)
		}
	}
	if c.Group {
		c.Org = ""
	}
	c.Note = unescape(value("NOTE"))
	if b, ok := get("BDAY"); ok {
		c.Birthday = parseBirthday(b)
	}
	return c, true
}

// Contact is a person card with the names of the groups it is in, e.g. «Семья».
type Contact struct {
	ExternalID string
	Name       string
	Org        string
	Note       string
	Birthday   string
	Groups     []string
	Related    []Related
}

// ToContacts keeps the people and gives each its group names; groups are not people.
func ToContacts(cards []Card) []Contact {
	groupsOf := map[string][]string{}
	for _, g := range cards {
		if !g.Group {
			continue
		}
		for _, uid := range g.Members {
			if !contains(groupsOf[uid], g.Name) {
				groupsOf[uid] = append(groupsOf[uid], g.Name)
			}
		}
	}
	var out []Contact
	for _, c := range cards {
		if c.Group {
			continue
		}
		out = append(out, Contact{ExternalID: c.UID, Name: c.Name, Org: c.Org, Note: c.Note,
			Birthday: c.Birthday, Groups: groupsOf[c.UID], Related: c.Related})
	}
	return out
}

func contains(xs []string, x string) bool {
	for _, s := range xs {
		if s == x {
			return true
		}
	}
	return false
}
