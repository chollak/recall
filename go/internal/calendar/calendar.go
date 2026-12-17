// Package calendar reads an iCalendar (.ics) feed, such as the secret iCal address of a Google
// or iCloud calendar, and lists one day's meetings for the morning brief. It understands
// the common cases only: timed and all-day events, time zones, and DAILY / WEEKLY / MONTHLY /
// YEARLY repeats with INTERVAL, BYDAY (weekly), UNTIL, COUNT, EXDATE and moved occurrences.
package calendar

import (
	"bufio"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Event is one VEVENT.
type Event struct {
	UID, Summary, Location string
	Attendees              []string // display names (CN), else e-mail
	Start, End             time.Time
	AllDay                 bool
	Rule                   *Rule
	ExDates                []time.Time
	// RecurrenceID is set on a moved or changed occurrence of a repeating event.
	RecurrenceID time.Time
	Cancelled    bool
}

// Rule is the part of an RRULE this package follows.
type Rule struct {
	Freq     string // DAILY, WEEKLY, MONTHLY, YEARLY
	Interval int
	ByDay    []time.Weekday
	Until    time.Time
	Count    int
}

// Occurrence is a meeting on the asked day.
type Occurrence struct {
	Summary, Location string
	Attendees         []string
	Start, End        time.Time
	AllDay            bool
}

// Parse reads the events of an .ics text; floating times are read in loc.
func Parse(ics string, loc *time.Location) []Event {
	var events []Event
	var cur *Event
	for _, line := range unfold(ics) {
		name, params, value := splitLine(line)
		switch {
		case name == "BEGIN" && value == "VEVENT":
			cur = &Event{}
		case name == "END" && value == "VEVENT":
			if cur != nil && !cur.Start.IsZero() {
				if cur.End.IsZero() {
					cur.End = cur.Start
					if cur.AllDay {
						cur.End = cur.Start.AddDate(0, 0, 1)
					}
				}
				events = append(events, *cur)
			}
			cur = nil
		case cur == nil:
		case name == "UID":
			cur.UID = value
		case name == "SUMMARY":
			cur.Summary = unescape(value)
		case name == "LOCATION":
			cur.Location = unescape(value)
		case name == "STATUS":
			cur.Cancelled = strings.EqualFold(value, "CANCELLED")
		case name == "DTSTART":
			cur.Start, cur.AllDay = parseTime(params, value, loc)
		case name == "DTEND":
			cur.End, _ = parseTime(params, value, loc)
		case name == "RECURRENCE-ID":
			cur.RecurrenceID, _ = parseTime(params, value, loc)
		case name == "EXDATE":
			for _, v := range strings.Split(value, ",") {
				if t, _ := parseTime(params, v, loc); !t.IsZero() {
					cur.ExDates = append(cur.ExDates, t)
				}
			}
		case name == "RRULE":
			cur.Rule = parseRule(value, loc)
		case name == "ATTENDEE":
			if who := attendee(params, value); who != "" {
				cur.Attendees = append(cur.Attendees, who)
			}
		}
	}
	return events
}

// OnDay lists the occurrences that start on the given local day, timed ones by start time
// after all-day ones; cancelled and moved-away occurrences are left out.
func OnDay(events []Event, day time.Time, loc *time.Location) []Occurrence {
	from := time.Date(day.In(loc).Year(), day.In(loc).Month(), day.In(loc).Day(), 0, 0, 0, 0, loc)
	to := from.AddDate(0, 0, 1)
	moved := map[string]bool{}
	for _, e := range events {
		if !e.RecurrenceID.IsZero() {
			moved[e.UID+"|"+e.RecurrenceID.UTC().Format(time.RFC3339)] = true
		}
	}
	var out []Occurrence
	add := func(e Event, start time.Time) {
		out = append(out, Occurrence{Summary: e.Summary, Location: e.Location, Attendees: e.Attendees,
			Start: start.In(loc), End: start.Add(e.End.Sub(e.Start)).In(loc), AllDay: e.AllDay})
	}
	for _, e := range events {
		if e.Cancelled {
			continue
		}
		if e.Rule == nil || !e.RecurrenceID.IsZero() {
			if startsIn(e, e.Start, from, to, loc) {
				add(e, e.Start)
			}
			continue
		}
		start, ok := e.occurrenceOn(from, loc)
		if !ok || moved[e.UID+"|"+start.UTC().Format(time.RFC3339)] || excluded(e, start) {
			continue
		}
		add(e, start)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].AllDay != out[j].AllDay {
			return out[i].AllDay
		}
		return out[i].Start.Before(out[j].Start)
	})
	return out
}

func startsIn(e Event, start, from, to time.Time, loc *time.Location) bool {
	if e.AllDay {
		// An all-day date is the same calendar day everywhere.
		y, m, d := start.Date()
		fy, fm, fd := from.Date()
		return y == fy && m == fm && d == fd
	}
	return !start.Before(from) && start.Before(to)
}

func excluded(e Event, start time.Time) bool {
	for _, x := range e.ExDates {
		if x.Equal(start) || (e.AllDay && sameDate(x, start)) {
			return true
		}
	}
	return false
}

// occurrenceOn is the start of the repeat that falls on the local day `from`, if any.
func (e Event) occurrenceOn(from time.Time, loc *time.Location) (time.Time, bool) {
	tz := e.Start.Location()
	y, m, d := from.Date()
	if !e.AllDay {
		// The local day can span two dates in the event's zone; try both.
		for _, cand := range []time.Time{from.In(tz), from.AddDate(0, 0, 1).Add(-time.Second).In(tz)} {
			y, m, d = cand.Date()
			start := time.Date(y, m, d, e.Start.Hour(), e.Start.Minute(), e.Start.Second(), 0, tz)
			if !start.Before(from) && start.Before(from.AddDate(0, 0, 1)) && e.repeatsOn(start) {
				return start, true
			}
		}
		return time.Time{}, false
	}
	start := time.Date(y, m, d, 0, 0, 0, 0, tz)
	return start, e.repeatsOn(start)
}

// repeatsOn says whether the rule produces an occurrence starting at t (on its date).
func (e Event) repeatsOn(t time.Time) bool {
	r := e.Rule
	if t.Before(e.Start) || (!r.Until.IsZero() && t.After(r.Until)) || !e.matches(t) {
		return false
	}
	if r.Count > 0 {
		n := 0
		for d := dateOf(e.Start); !d.After(dateOf(t)); d = d.AddDate(0, 0, 1) {
			if e.matches(d) {
				if n++; n > r.Count {
					return false
				}
			}
			if d.Sub(dateOf(e.Start)) > 5*366*24*time.Hour {
				return false
			}
		}
	}
	return true
}

func (e Event) matches(t time.Time) bool {
	r, s := e.Rule, e.Start
	days := int(dateOf(t).Sub(dateOf(s)).Hours()/24 + 0.5)
	switch r.Freq {
	case "DAILY":
		return days%r.Interval == 0
	case "WEEKLY":
		byDay := r.ByDay
		if len(byDay) == 0 {
			byDay = []time.Weekday{s.Weekday()}
		}
		if !hasDay(byDay, t.Weekday()) {
			return false
		}
		weeks := int(mondayOf(t).Sub(mondayOf(s)).Hours()/24+0.5) / 7
		return weeks%r.Interval == 0
	case "MONTHLY":
		months := (t.Year()-s.Year())*12 + int(t.Month()-s.Month())
		return t.Day() == s.Day() && months%r.Interval == 0
	case "YEARLY":
		return t.Month() == s.Month() && t.Day() == s.Day() && (t.Year()-s.Year())%r.Interval == 0
	}
	return false
}

func dateOf(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

func mondayOf(t time.Time) time.Time {
	d := dateOf(t)
	return d.AddDate(0, 0, -((int(d.Weekday()) + 6) % 7))
}

func sameDate(a, b time.Time) bool { return dateOf(a).Equal(dateOf(b)) }

func hasDay(days []time.Weekday, d time.Weekday) bool {
	for _, x := range days {
		if x == d {
			return true
		}
	}
	return false
}

var weekdays = map[string]time.Weekday{"MO": time.Monday, "TU": time.Tuesday, "WE": time.Wednesday,
	"TH": time.Thursday, "FR": time.Friday, "SA": time.Saturday, "SU": time.Sunday}

func parseRule(v string, loc *time.Location) *Rule {
	r := &Rule{Interval: 1}
	for _, part := range strings.Split(v, ";") {
		k, val, _ := strings.Cut(part, "=")
		switch k {
		case "FREQ":
			r.Freq = val
		case "INTERVAL":
			if n, err := strconv.Atoi(val); err == nil && n > 0 {
				r.Interval = n
			}
		case "COUNT":
			r.Count, _ = strconv.Atoi(val)
		case "UNTIL":
			r.Until, _ = parseTime(nil, val, loc)
			if len(val) == 8 { // a date: the whole day counts
				r.Until = r.Until.AddDate(0, 0, 1).Add(-time.Second)
			}
		case "BYDAY":
			for _, d := range strings.Split(val, ",") {
				if wd, ok := weekdays[d]; ok { // ordinals such as 2MO are not followed
					r.ByDay = append(r.ByDay, wd)
				}
			}
		}
	}
	switch r.Freq {
	case "DAILY", "WEEKLY", "MONTHLY", "YEARLY":
		return r
	}
	return nil
}

func parseTime(params map[string]string, v string, loc *time.Location) (time.Time, bool) {
	v = strings.TrimSpace(v)
	if len(v) == 8 || params["VALUE"] == "DATE" {
		t, err := time.ParseInLocation("20060102", v[:min(8, len(v))], loc)
		if err != nil {
			return time.Time{}, false
		}
		return t, true
	}
	if strings.HasSuffix(v, "Z") {
		t, _ := time.Parse("20060102T150405Z", v)
		return t, false
	}
	in := loc
	if tz := params["TZID"]; tz != "" {
		if l, err := time.LoadLocation(strings.Trim(tz, `"`)); err == nil {
			in = l
		}
	}
	t, _ := time.ParseInLocation("20060102T150405", v, in)
	return t, false
}

func attendee(params map[string]string, value string) string {
	if cn := strings.Trim(params["CN"], `"`); cn != "" {
		return cn
	}
	return strings.TrimPrefix(strings.TrimPrefix(value, "mailto:"), "MAILTO:")
}

// unfold joins RFC 5545 continuation lines (starting with a space or tab).
func unfold(ics string) []string {
	var lines []string
	sc := bufio.NewScanner(strings.NewReader(ics))
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		l := strings.TrimRight(sc.Text(), "\r")
		if (strings.HasPrefix(l, " ") || strings.HasPrefix(l, "\t")) && len(lines) > 0 {
			lines[len(lines)-1] += l[1:]
			continue
		}
		lines = append(lines, l)
	}
	return lines
}

// splitLine splits "NAME;P=V;Q=W:value" (a colon inside a quoted parameter does not count).
func splitLine(line string) (string, map[string]string, string) {
	quoted, colon := false, -1
	for i, r := range line {
		if r == '"' {
			quoted = !quoted
		}
		if r == ':' && !quoted {
			colon = i
			break
		}
	}
	if colon < 0 {
		return "", nil, ""
	}
	head, value := line[:colon], line[colon+1:]
	parts := strings.Split(head, ";")
	params := map[string]string{}
	for _, p := range parts[1:] {
		if k, v, ok := strings.Cut(p, "="); ok {
			params[strings.ToUpper(k)] = v
		}
	}
	return strings.ToUpper(parts[0]), params, value
}

func unescape(s string) string {
	return strings.NewReplacer(`\n`, " ", `\N`, " ", `\,`, ",", `\;`, ";", `\\`, `\`).Replace(s)
}
