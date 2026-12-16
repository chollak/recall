package extract

import (
	"regexp"
	"strings"
)

// ChunkMaxChars is ~400 tokens: small enough to be specific, big enough to keep context.
const ChunkMaxChars = 1600

const overlapChars = 200

var (
	paragraphs = regexp.MustCompile(`\n{2,}`)
	sentence   = regexp.MustCompile(`([.!?…])\s+`)
)

func runes(s string) int { return len([]rune(s)) }

// Chunk splits text on paragraph, then sentence, then word boundaries, with a small
// overlap so a thought cut in two is still findable from either side.
func Chunk(text string, maxChars int) []string {
	clean := strings.TrimSpace(strings.ReplaceAll(text, "\r\n", "\n"))
	if clean == "" {
		return nil
	}
	if runes(clean) <= maxChars {
		return []string{clean}
	}
	var pieces []string
	for _, p := range paragraphs.Split(clean, -1) {
		if runes(p) <= maxChars {
			pieces = append(pieces, p)
			continue
		}
		for _, s := range splitSentences(p) {
			if runes(s) <= maxChars {
				pieces = append(pieces, s)
			} else {
				pieces = append(pieces, hardSplit(s, maxChars)...)
			}
		}
	}
	var chunks []string
	current := ""
	for _, piece := range pieces {
		next := piece
		if current != "" {
			next = current + "\n\n" + piece
		}
		if runes(next) <= maxChars {
			current = next
			continue
		}
		if current != "" {
			chunks = append(chunks, current)
		}
		r := []rune(current)
		tail := string(r[max(0, len(r)-overlapChars):])
		overlap := ""
		if i := strings.IndexByte(tail, ' '); i >= 0 {
			overlap = tail[i+1:]
		}
		if overlap != "" && runes(overlap)+runes(piece)+2 <= maxChars {
			current = overlap + "\n\n" + piece
		} else {
			current = piece
		}
	}
	if current != "" {
		chunks = append(chunks, current)
	}
	return chunks
}

// splitSentences splits after . ! ? … followed by whitespace (JS lookbehind in chunk.ts).
func splitSentences(p string) []string {
	var out []string
	last := 0
	for _, m := range sentence.FindAllStringSubmatchIndex(p, -1) {
		out = append(out, p[last:m[3]])
		last = m[1]
	}
	return append(out, p[last:])
}

func hardSplit(text string, maxChars int) []string {
	var out []string
	rest := []rune(text)
	for len(rest) > maxChars {
		at := maxChars
		if cut := lastSpace(rest[:maxChars+1]); cut > maxChars/2 {
			at = cut
		}
		out = append(out, strings.TrimSpace(string(rest[:at])))
		rest = []rune(strings.TrimSpace(string(rest[at:])))
	}
	if len(rest) > 0 {
		out = append(out, string(rest))
	}
	return out
}

func lastSpace(r []rune) int {
	for i := len(r) - 1; i >= 0; i-- {
		if r[i] == ' ' {
			return i
		}
	}
	return -1
}

// EmbeddingInput puts the item's title and summary before a chunk, so a chunk that never
// names its topic still lands near queries about it.
func EmbeddingInput(chunk, title, summary string) string {
	return title + "\n" + summary + "\n\n" + chunk
}
