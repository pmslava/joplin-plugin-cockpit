/** README ******************************************************************************************************************************************
 * The rules of INLINE TAGS (2.12): words like +AB, //2026-11-30, @Atendee and #Project written inside a note's lines, as the owner writes them in  *
 * `- [ ] +AB //2026-11-30 @Atendee #Project Task description`. One file holds every rule - what a tag is, which lines carry one, what is skipped,  *
 * what a typed search term owns, which line a filter matches, how a tag is coloured - so the index, the search, the list, the editor and the       *
 * viewer cannot disagree. The syntax is Inline Tag Navigator's (Alon Diament's plugin, which the owner used before), so his notes read the same in *
 * both.                                                                                                                                            *
 *                                                                                                                                                  *
 * WHAT A LINE IS. Every rule works per line of `body.split('\n')`, on the line as written: a trailing carriage return is dropped first, so a CRLF  *
 * body reads like an LF one. A line is kept only when it carries at least one tag that survives the skipping rules and the exclude pattern; each   *
 * line carries ONLY its own tags (no inheritance from a parent bullet, a heading or the front matter, no tag values, no relative date tags).       *
 *                                                                                                                                                  *
 * WHAT IS SKIPPED ("omit tags in codeblocks, copy snippets, etc."): fenced code (backtick and tilde fences, closed by a fence of the same          *
 * character at least as long), indented code by Tag Navigator's rule (four columns after a blank line while no list is open), inline code spans of *
 * any backtick count (which covers Click-to-Copy's [[`value`]]), a front-matter block at the top, and HTML comments on one line or across lines. A *
 * tag is judged by its own position on the line, so `#a` before a code span and `#a` inside it are told apart.                                     *
 *                                                                                                                                                  *
 * THE SHAPES THE OTHER MODULES READ                                                                                                                *
 *   syntax  { tag, exclude, key, problems }  - tag: a RegExp with the g flag (lastIndex is reset around every use here; a caller that runs         *
 *                                              it itself must do the same); exclude: a RegExp without flags, or null; key: the canonical           *
 *                                              string of the two effective sources (JSON of [RULES_REVISION, tagSource, excludeSource]); problems: *
 *                                              [{ setting, reason }], setting 'tagRegex' | 'excludeRegex', reason 'unsafe' | 'invalid' |           *
 *                                              'unsupported'; empty when all is well.                                                              *
 *   line    { n, text, tags, labels, dates, box }                                                                                                  *
 *           n      - the 0-based index into body.split('\n').                                                                                      *
 *           text   - displayText of the line: without its indent, quote prefix, list marker and box, trimmed, cut at 400 characters.               *
 *           tags   - the kept tags of the line, LOWERCASED full matches with their prefix ('+ab', '//2026-11-30'), each once, in line order: what  *
 *                    every match is made on.                                                                                                       *
 *           labels - the same tags in the casing written, parallel to `tags` (same length, same order): what a name list shows. A line that holds  *
 *                    `#Proj` and later `#proj` keeps the first spelling.                                                                           *
 *           dates  - the YYYY-MM-DD values of the slash tags that are valid calendar dates ('//2026-11-30' -> '2026-11-30'), each once.            *
 *           box    - 0 for `- [ ]`, 1 for `- [x]` / `- [X]`, -1 for a line without a box (bullets -, *, +, 1., 1); any indent; `>` quotes          *
 *                    allowed).                                                                                                                     *
 *   filter  { tags: [{ key, neg }], from, to, box, any }  or null for "no inline term typed"                                                       *
 *           tags   - key: a lowercased tag as typed ('@sloan', '#proj'); neg: true for a term typed with a leading '-'. Each (key, neg) once.      *
 *           from, to - 'YYYY-MM-DD' or null; both days inclusive. Repeated, the narrowest wins (the latest from, the earliest to).                 *
 *           box    - 0 or 1 when box:0 / box:1 was typed, -1 when not (the last one typed wins).                                                   *
 *           any    - true when `any:1` was typed beside an owned term: the positive tag terms then mean "at least one of them".                    *
 *                                                                                                                                                  *
 * API                                                                                                                                              *
 *   DEFAULT_TAG_REGEX, DEFAULT_EXCLUDE_REGEX  - the owner's two patterns (strings).                                                                *
 *   DEFAULT_COLOURS                           - { hash, at, plus, slash }, each { background, text }: the owner's colours.                         *
 *   RULES_REVISION                            - the parsing rules' revision, part of every syntax key (raise it when parseBody changes).           *
 *   SCAN_LIMIT                                - the characters of one line the tag pattern is run over (5,000); tags beyond are not found.         *
 *   isRegexSafe(pattern)                      - Tag Navigator's ReDoS heuristic: false for a pattern shaped like catastrophic backtracking.        *
 *   compile({ tagRegex, excludeRegex }, probe?) - the syntax above. Absent (undefined/null) means the default for both; an empty tag               *
 *                                               pattern means the default, an empty exclude pattern means no exclusion. Unsafe (by the text of     *
 *                                               the pattern, or by a timed probe on hostile text with the clock probe.now, Date.now by default)    *
 *                                               or broken falls back and says so.                                                                  *
 *   kindOf(tag)                               - 'hash' | 'at' | 'plus' | 'slash' | 'other' by the first character.                                 *
 *   parseBody(body, syntax)                   - the tagged lines of a body, in line order.                                                         *
 *   segments(text, syntax, tags?)             - [{ text, kind }] covering `text` exactly; kind null for plain text, else the tag's kind. `tags`    *
 *                                               (a line's stored tags) limits the marks to those keys, so a line drawn from the index marks        *
 *                                               exactly what parseBody kept even where a comment carried over from the line above hid a copy.      *
 *   displayText(rawLine)                      - the `text` a line is stored with.                                                                  *
 *   locate(lines, n, text)                    - the index of the line whose displayText equals text: n itself, else the nearest one (the line      *
 *                                               below first on a tie), else -1. `lines` is body.split('\n') (a body string is split for the        *
 *                                               caller).                                                                                           *
 *   setBox(rawLine, checked)                  - the line with its box set to that state (the ONE character between the brackets; a line already in *
 *                                               that state comes back unchanged), or null when the line has no box.                                *
 *   parseQuery(typed, syntax, enabled, todayISO) - { rest, filter }: the typed search split into what Joplin reads and the inline filter.          *
 *   filterKey(filter)                         - a canonical string of a filter ('' for null), order-independent, for cache keys.                   *
 *   matchLine(line, filter, todayISO)         - whether a stored line answers the filter (true for a null filter).                                 *
 *   splitColourPair(value), colourPair(value, fallback) - a colour setting's "<background> <text>" read into its two halves.                       *
 *   cssFor(colours)                           - the stylesheet for .cockpit-itag and .cockpit-itag--hash|at|plus|slash|other.                      *
 *   createIndex()                             - the in-memory index of tagged lines by note (see its banner).                                      *
 *                                                                                                                                                  *
 * Pure on purpose: no joplin, no DOM, never Date.now() (today comes in as a parameter). The very same file is require()d by the Node test harness  *
 * (module.exports below) and bundled by webpack into the host (require("./inlineTags")) and into the content scripts.                              *
 ***************************************************************************************************************************************************/
;(function(root, factory){
    var api = factory()
    if (typeof module !== 'undefined' && module.exports) module.exports = api        // Node test harness (require)
    if (typeof window !== 'undefined') window.CockpitInlineTagRules = api             // harmless webview export (unused there)
    else if (root) root.CockpitInlineTagRules = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function(){
    'use strict'

    /** The owner's tag pattern, from his Tag Navigator settings: a prefix (#, @, + or //) right after the line start or whitespace, then a body up to
     * whitespace or one of # @ ' " , . ( ) [ ] : ; ? \ . So `(#x)`, `a@b.com`, `C++`, `https://host` and `# Title` are not tags and `#tag.` is #tag. */
    var DEFAULT_TAG_REGEX = '(?<=^|\\s)([#@+]|\\/\\/)([^\\s#@\'",.()\\[\\]:;\\?\\\\]+)'
    /** The owner's exclude pattern, tested on the LOWERCASED tag: issue numbers (#123) and hex colours (#c0ffee, and so #C0FF1E too). */
    var DEFAULT_EXCLUDE_REGEX = '#(\\d+|[0-9a-f]{6})$'
    /** The owner's chip colours (background / text), padding 0 2px, radius 5px. */
    var DEFAULT_COLOURS = Object.freeze({
        hash: Object.freeze({ background: '#3f5566', text: '#aebfcd' }),
        at: Object.freeze({ background: '#2b2454', text: '#b1abda' }),
        plus: Object.freeze({ background: '#003b00', text: '#94b894' }),
        slash: Object.freeze({ background: '#3f3f3f', text: '#c2c2c2' }),
    })
    var COLOUR_KINDS = ['hash', 'at', 'plus', 'slash']
    /** The longest text a stored line keeps. A line is a list entry, not a paragraph; the cut also bounds what a saved index holds per line. */
    var TEXT_LIMIT = 400
    /** RULES_REVISION: the revision of the parsing rules, folded into compile()'s key. RAISE IT whenever parseBody could give different lines for
     * the same body (a skip rule, the line shape, the text cut, the scan limit): the key is what empties the index and what refuses a saved index
     * file, and a local test build keeps the plugin version, so without this a file written under the old rules would be trusted. 2: 2.12's
     * review round (quoted and indented fences, the scan limit, the pattern probe). 3: a fence opened in a list item ends with the item. */
    var RULES_REVISION = 3
    /** SCAN_LIMIT: how much of one line the tag pattern is run over. A pattern that is merely polynomial (the probe below lets those through when
     * they stay quick) costs what the line's length to that power costs, so a pasted line of minified code could still hold the host for seconds;
     * past this many characters no tag is looked for. The editor and viewer scripts apply the same cap. */
    var SCAN_LIMIT = 5000
    /** The pattern probe (compile): a step of the probe slower than this refuses the pattern. */
    var PROBE_BUDGET_MS = 25
    /** ...and the longest text it tries, in characters: past the length a real tag ever has, short of what makes a sane quadratic pattern slow. */
    var PROBE_MAX_CHARS = 2000
    /** The hostile text families: a unit repeated, then a character that makes the match fail and so forces every way back to be tried. */
    var PROBE_UNITS = ['a', 'word ', '#ab ', '1']
    var PROBE_TAILS = ['!', '\u0001']

    /** isRegexSafe *********************************************************************************************************************************
     * Ported from Inline Tag Navigator, Copyright (c) 2024 Alon Diament, MIT License (src/utils.ts, isRegexSafe). A user's pattern runs over every *
     * line of every note, so one shaped for catastrophic backtracking would freeze the plugin host on a long line. This is Tag Navigator's         *
     * heuristic, plus one rule of Cockpit's own (the last below): it refuses nested quantifiers, a quantified alternation, deep nesting, very long *
     * patterns, (.*)* and stacked quantifiers, and any group holding a quantifier that is itself repeated by *, + or {n,} - (\w+\s?)*! and         *
     * (a+){2,}b passed Tag Navigator's list and took seconds on seven words. It is a heuristic, not a proof: compile() also times the pattern on   *
     * hostile text (patternRunsAway), and the scan reads at most SCAN_LIMIT characters of a line.                                                  *
     ***********************************************************************************************************************************************/
    function isRegexSafe(pattern){
        var dangerousPatterns = [
            // Nested quantifiers like (a+)+ or (a*)* or (a+)*
            /\([^)]*[+*]\)[+*]/,
            // Alternation with overlapping patterns like (a|a)*
            /\([^)]*\|[^)]*\)[+*]/,
            // Excessive nesting depth
            /\([^)]*\([^)]*\([^)]*\(/,
            // Very long strings that could cause exponential backtracking
            /.{200,}/,
            // Catastrophic backtracking patterns like (.*)*
            /\(\.\*\)[+*]/,
            // Multiple consecutive quantifiers (but allow legitimate non-greedy patterns like *?, +?, ??)
            /[+*]{2,}|[+*?]\?[+*]|\?[+*]/,
            // Cockpit: a group that holds a quantifier and is itself repeated without an upper bound, like (\w+\s?)*, (?:a+){2,} or (#\w+){1,}
            /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,\d*\})(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,\d*\})/,
        ]
        var source = String(pattern)
        return !dangerousPatterns.some(function(dangerous){ return dangerous.test(source) })
    }

    // A RegExp, or null when the engine refuses the source.
    function tryRegExp(source, flags){
        try {
            return new RegExp(source, flags)
        } catch (error) {
            return null
        }
    }

    // The probe's sizes, in units: one more at a time while small (an exponential pattern grows several times per unit, so the step that trips
    // the budget can only cost a few budgets), then a quarter more at a time up to PROBE_MAX_CHARS (where a polynomial pattern shows).
    function probeCounts(unitLength){
        var counts = []
        var most = Math.max(1, Math.floor(PROBE_MAX_CHARS / unitLength))
        for (var count = 1; count <= Math.min(32, most); count++) counts.push(count)
        for (var next = 40; next <= most; next = Math.ceil(next * 1.25)) counts.push(next)
        return counts
    }

    // How long one probe step takes: the tag pattern walked over the text as scanTags walks a line, the exclude pattern tested once.
    function timeStep(regex, text, global, now){
        var started = now()
        if (global){
            regex.lastIndex = 0
            var match
            while ((match = regex.exec(text)) !== null){
                if (!match[0]){
                    regex.lastIndex = match.index + 1
                    if (regex.lastIndex > text.length) break
                }
            }
            regex.lastIndex = 0
        } else {
            regex.test(text)
        }
        return now() - started
    }

    /** patternRunsAway *****************************************************************************************************************************
     * The timed half of the safety check, because no static rule catches every shape of catastrophic backtracking. The compiled pattern is run     *
     * over a few families of hostile text of growing size - repeated letters, words, tag-like tokens and digits, each ended by a character that    *
     * makes the match fail - and a step slower than PROBE_BUDGET_MS refuses it. A slow step is ALWAYS run once more before it counts, however slow *
     * it was: a pause of the machine (a collection, another process, a busy startup) must not flip a sane pattern to the default, which would      *
     * change the key, empty the index, read every note again and refuse the saved file. A hostile pattern still costs a bounded time, as the steps *
     * grow slowly. A sane pattern costs a few milliseconds in all: it runs at startup and on a setting change, in the host and in each content     *
     * script. `now` is the clock, a parameter so the harness can drive it.                                                                         *
     ***********************************************************************************************************************************************/
    function patternRunsAway(regex, global, now){
        for (var unit = 0; unit < PROBE_UNITS.length; unit++){
            var counts = probeCounts(PROBE_UNITS[unit].length)
            for (var tail = 0; tail < PROBE_TAILS.length; tail++){
                for (var step = 0; step < counts.length; step++){
                    var text = PROBE_UNITS[unit].repeat(counts[step]) + PROBE_TAILS[tail]
                    var took = timeStep(regex, text, global, now)
                    if (took > PROBE_BUDGET_MS && timeStep(regex, text, global, now) > PROBE_BUDGET_MS) return true
                }
            }
        }
        return false
    }

    /** compile *************************************************************************************************************************************
     * The two settings turned into the syntax every other function takes. A pattern the user typed can be empty, broken or dangerous, and none of  *
     * those may stop Cockpit: the tag pattern then falls back to the owner's default and the exclude pattern to no exclusion, and `problems` says  *
     * which setting failed and why, so a settings screen or a log can tell the user. Absent values (undefined or null) are the defaults, which is  *
     * what compile({}) gives. The tag pattern always gets the g flag (the scan walks the matches); the exclude pattern gets none, so its test()    *
     * carries no state between tags. `key` changes exactly when the effective patterns change, or the parsing rules (RULES_REVISION): the index is *
     * emptied on a changed key and a saved index under another key is refused.                                                                     *
     *                                                                                                                                              *
     * UNSAFE is decided twice: by isRegexSafe on the text of the pattern, then by patternRunsAway on the compiled pattern with the clock in        *
     * `probe.now` (Date.now when not given). The owner's two default patterns are known to be safe and skip both, so compile({}) costs nothing.    *
     * A pattern that is refused falls back exactly as a broken one does.                                                                           *
     ***********************************************************************************************************************************************/
    function compile(options, probe){
        var source = options || {}
        var now = probe && typeof probe.now === 'function' ? probe.now : Date.now
        var problems = []
        var tagSource = source.tagRegex === undefined || source.tagRegex === null ? DEFAULT_TAG_REGEX : String(source.tagRegex)
        var tag = null
        if (tagSource.trim() === '') tagSource = DEFAULT_TAG_REGEX
        if (tagSource !== DEFAULT_TAG_REGEX){
            if (!isRegexSafe(tagSource)) problems.push({ setting: 'tagRegex', reason: 'unsafe' })
            else if (!(tag = tryRegExp(tagSource, 'g'))) problems.push({ setting: 'tagRegex', reason: 'invalid' })
            else if (patternRunsAway(tag, true, now)){
                problems.push({ setting: 'tagRegex', reason: 'unsafe' })
                tag = null
            }
            if (!tag) tagSource = DEFAULT_TAG_REGEX
        }
        if (!tag){
            tag = tryRegExp(DEFAULT_TAG_REGEX, 'g')
            // An engine without lookbehind cannot run the default either: no tags at all, rather than a throw on every body.
            if (!tag) problems.push({ setting: 'tagRegex', reason: 'unsupported' })
        }
        var excludeSource = source.excludeRegex === undefined || source.excludeRegex === null ? DEFAULT_EXCLUDE_REGEX : String(source.excludeRegex)
        var exclude = null
        if (excludeSource.trim() === ''){
            excludeSource = ''
        } else if (excludeSource === DEFAULT_EXCLUDE_REGEX){
            exclude = tryRegExp(excludeSource, '')
        } else if (!isRegexSafe(excludeSource)){
            problems.push({ setting: 'excludeRegex', reason: 'unsafe' })
            excludeSource = ''
        } else if (!(exclude = tryRegExp(excludeSource, ''))){
            problems.push({ setting: 'excludeRegex', reason: 'invalid' })
            excludeSource = ''
        } else if (patternRunsAway(exclude, false, now)){
            problems.push({ setting: 'excludeRegex', reason: 'unsafe' })
            exclude = null
            excludeSource = ''
        }
        return { tag: tag, exclude: exclude, key: JSON.stringify([RULES_REVISION, tagSource, excludeSource]), problems: problems }
    }

    /** kindOf **************************************************************************************************************************************
     * A tag's kind by its first character: the colour it is drawn in and the dropdown list it is offered in.                                       *
     ***********************************************************************************************************************************************/
    function kindOf(tag){
        var first = String(tag == null ? '' : tag).charAt(0)
        if (first === '#') return 'hash'
        if (first === '@') return 'at'
        if (first === '+') return 'plus'
        if (first === '/') return 'slash'
        return 'other'
    }

    // The index of the next run of exactly `run` backticks at or after `from`, or -1.
    function backtickRunAt(line, from, run){
        var at = line.indexOf('`', from)
        while (at >= 0){
            var end = at
            while (line.charCodeAt(end) === 96) end++
            if (end - at === run) return at
            at = line.indexOf('`', end)
        }
        return -1
    }

    /** maskLine ************************************************************************************************************************************
     * The stretches of one line that are inline code or an HTML comment, as [start, end) pairs, scanned left to right the way Markdown reads them: *
     * whichever opens first wins, so a backtick inside a comment opens nothing and a `<!--` inside a code span opens no comment. A code span is a  *
     * run of N backticks closed by the next run of exactly N (so ``a `b` c`` is one span; Tag Navigator paired single backticks only); a run that  *
     * is never closed is literal text, as is a backtick escaped with a backslash. `inComment` says a comment from an earlier line is still open;   *
     * the answer says whether one is open at the end of this line.                                                                                 *
     ***********************************************************************************************************************************************/
    function maskLine(line, inComment){
        var ranges = []
        var index = 0
        var length = line.length
        if (inComment){
            var close = line.indexOf('-->')
            if (close < 0) return { ranges: [[0, length]], inComment: true }
            ranges.push([0, close + 3])
            index = close + 3
        }
        while (index < length){
            var code = line.charCodeAt(index)
            if (code === 96){
                var run = 1
                while (line.charCodeAt(index + run) === 96) run++
                var backslashes = 0
                while (index - backslashes - 1 >= 0 && line.charCodeAt(index - backslashes - 1) === 92) backslashes++
                var closeAt = backslashes % 2 ? -1 : backtickRunAt(line, index + run, run)
                if (closeAt < 0){
                    index += run
                    continue
                }
                ranges.push([index, closeAt + run])
                index = closeAt + run
                continue
            }
            if (code === 60 && line.startsWith('<!--', index)){
                var end = line.indexOf('-->', index + 4)
                if (end < 0){
                    ranges.push([index, length])
                    return { ranges: ranges, inComment: true }
                }
                ranges.push([index, end + 3])
                index = end + 3
                continue
            }
            index++
        }
        return { ranges: ranges, inComment: false }
    }

    function insideRanges(ranges, position){
        for (var index = 0; index < ranges.length; index++){
            if (position >= ranges[index][0] && position < ranges[index][1]) return true
        }
        return false
    }

    /** scanTags ************************************************************************************************************************************
     * Every tag on one line that the rules keep, in line order, as { index, label, key }: the regex runs on the line as written, a match inside a  *
     * masked stretch is dropped by its OWN position (Tag Navigator judged a tag by the first indexOf of its text, so `#a` inside a code span hid   *
     * an `#a` after it), and the exclude pattern is tested on the lowercased match. A pattern that can match the empty string is stepped past such *
     * a match instead of looping on it. `ranges` is the line's mask when the caller already has it; otherwise it is computed only once a match     *
     * needs it and the line has a backtick or a comment opener at all. Only the first SCAN_LIMIT characters are read; a tag that runs into that    *
     * edge of a longer line is cut, so it is left out rather than stored half.                                                                     *
     ***********************************************************************************************************************************************/
    function scanTags(fullLine, syntax, ranges){
        var found = []
        var regex = syntax && syntax.tag
        if (!regex) return found
        var capped = fullLine.length > SCAN_LIMIT
        var line = capped ? fullLine.slice(0, SCAN_LIMIT) : fullLine
        var mask = ranges || null
        regex.lastIndex = 0
        var match
        while ((match = regex.exec(line)) !== null){
            var label = match[0]
            if (!label){
                regex.lastIndex = match.index + 1
                if (regex.lastIndex > line.length) break
                continue
            }
            if (mask === null) mask = (fullLine.indexOf('`') >= 0 || fullLine.indexOf('<!--') >= 0) ? maskLine(fullLine, false).ranges : []
            if (mask.length && insideRanges(mask, match.index)) continue
            if (capped && match.index + label.length >= SCAN_LIMIT) continue
            var key = label.toLowerCase()
            if (syntax.exclude && syntax.exclude.test(key)) continue
            found.push({ index: match.index, label: label, key: key })
        }
        regex.lastIndex = 0
        return found
    }

    /** lineHead ************************************************************************************************************************************
     * Where a line's own text starts and where its box is: the indent, any `>` quote prefixes, a list marker (-, *, + or 1. / 1) followed by       *
     * whitespace or the end), and right after a marker a box `[ ]`, `[x]` or `[X]` followed by whitespace or the end. A box without a marker is    *
     * not a box (Markdown would not draw one), and `+AB` at the line start is a tag, not a bullet, as no space follows the plus.                   *
     ***********************************************************************************************************************************************/
    var LINE_HEAD = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:([-*+]|\d{1,9}[.)])(?:[ \t]+|$))?/
    var BOX_AT_HEAD = /^\[([ xX])\](?=[ \t]|$)/
    function lineHead(line){
        var head = LINE_HEAD.exec(line)
        var textStart = head[0].length
        var boxAt = -1
        var box = -1
        if (head[1]){
            var boxMatch = BOX_AT_HEAD.exec(line.slice(textStart))
            if (boxMatch){
                boxAt = textStart + 1
                box = boxMatch[1] === ' ' ? 0 : 1
                textStart += 3
            }
        }
        return { textStart: textStart, boxAt: boxAt, box: box }
    }

    function withoutCarriageReturn(line){
        var text = String(line == null ? '' : line)
        return text.charCodeAt(text.length - 1) === 13 ? text.slice(0, -1) : text
    }

    /** displayText *********************************************************************************************************************************
     * The text a line is stored and drawn with: no indent, quote prefix, list marker or box, trimmed, at most 400 characters (a cut never leaves   *
     * half of a surrogate pair). It is also what locate() compares, so a stored line is found again by exactly the text it was stored with.        *
     ***********************************************************************************************************************************************/
    function displayText(rawLine){
        var line = withoutCarriageReturn(rawLine)
        var text = line.slice(lineHead(line).textStart).trim()
        if (text.length > TEXT_LIMIT){
            text = text.slice(0, TEXT_LIMIT)
            var last = text.charCodeAt(text.length - 1)
            if (last >= 0xD800 && last <= 0xDBFF) text = text.slice(0, -1)
        }
        return text
    }

    // A YYYY-MM-DD string that names a real calendar day (leap years included), by arithmetic: no Date, no time zone.
    function isCalendarDay(value){
        var parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
        if (!parts) return false
        var year = Number(parts[1])
        var month = Number(parts[2])
        var day = Number(parts[3])
        if (month < 1 || month > 12 || day < 1) return false
        var leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
        var lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        return day <= lengths[month - 1]
    }

    // The calendar day of a slash tag ('//2026-11-30' -> '2026-11-30'), or null.
    function dateOfTag(key){
        if (kindOf(key) !== 'slash') return null
        var value = key.replace(/^\/+/, '')
        return isCalendarDay(value) ? value : null
    }

    /** frontMatterRange ****************************************************************************************************************************
     * Ported from Inline Tag Navigator, Copyright (c) 2024 Alon Diament, MIT License (src/parser.ts, getMatterRange, without its middle-matter     *
     * mode). A front-matter block is a `---` on the first non-empty line and the next `---` below it; both lines and everything between are        *
     * metadata, not text. Without a closing `---` there is no block (a lone rule at the top is a thematic break).                                  *
     ***********************************************************************************************************************************************/
    function frontMatterRange(lines){
        var clean = function(line){ return String(line).replace(/^﻿/, '').trim() }
        var startLine = -1
        for (var index = 0; index < lines.length; index++){
            var trimmed = clean(lines[index])
            if (!trimmed) continue
            if (trimmed === '---') startLine = index
            break
        }
        if (startLine === -1) return null
        for (var next = startLine + 1; next < lines.length; next++){
            if (clean(lines[next]) === '---') return { startLine: startLine, endLine: next }
        }
        return null
    }

    var FENCE = /^\s*(`{3,}|~{3,})(.*)$/
    var QUOTE_PREFIX = /^(?:[ \t]*>[ \t]?)+/

    // A line's blockquote depth (how many `>` lead it) and what is left of it once they are taken off.
    function quoteOf(line){
        var prefix = QUOTE_PREFIX.exec(line)
        if (!prefix) return { depth: 0, inner: line }
        return { depth: prefix[0].split('>').length - 1, inner: line.slice(prefix[0].length) }
    }

    /** parseBody ***********************************************************************************************************************************
     * Ported from Inline Tag Navigator, Copyright (c) 2024 Alon Diament, MIT License (src/parser.ts, parseTagsLines: the line walk, the            *
     * indented-code test and its list tracking). What differs, by the 2.12 brief: tilde fences count and a fence closes only on the same character *
     * at least as long with nothing after it; inline code spans of any length and HTML comments (also across lines) are masked per tag position;   *
     * the front matter is skipped; nothing is inherited, expanded into parents or rewritten (no tag values, no relative dates).                    *
     *                                                                                                                                              *
     * THE INDENTED-CODE RULE, as Tag Navigator learned it (its issue 46): an indented code block and a paragraph continuing a list item look the   *
     * same line by line - a blank line, then four columns of indent - and only an open list tells them apart, so the list state is tracked on      *
     * every line. A tab counts as four columns. A thematic break (`* * *`) is not a list marker. A marker opens a list only from outside an        *
     * indented block, so a snippet whose first line looks like a list item does not leak the rest of the snippet; only a new top-level block after *
     * a blank line closes it.                                                                                                                      *
     *                                                                                                                                              *
     * FENCES AND THEIR CONTAINERS (the 2.12 review): a fence inside a quote is a fence (`> ```` opens one), and it ends where its quote ends, as   *
     * Markdown ends a quoted code block on the first line without the `>`; inside a fence only a closing line at the same quote depth closes it. A *
     * fence-shaped line that is itself indented code (four columns, no open list, after a blank line or inside indented code) is code text, not a  *
     * fence, so it cannot swallow the rest of the note. A fence opened inside a list item ends with the item, as CommonMark has it: at the first   *
     * non-blank line indented less than the fence's own line, which is then read afresh. A fence at the top level left open runs to the end of the *
     * note.                                                                                                                                        *
     ***********************************************************************************************************************************************/
    function parseBody(body, syntax){
        var out = []
        if (!syntax || !syntax.tag) return out
        var rawLines = String(body == null ? '' : body).split('\n')
        var matter = frontMatterRange(rawLines)
        var fence = null
        var inIndentedCode = false
        var inList = false
        var prevLineBlank = true      // the start of a note behaves like the line after a blank
        var inComment = false
        for (var n = 0; n < rawLines.length; n++){
            var line = withoutCarriageReturn(rawLines[n])
            var inMatter = !!matter && n >= matter.startLine && n <= matter.endLine
            // A comment carried over from above holds even a fence-shaped line: Markdown ends an HTML comment only at its -->.
            var startsInComment = inComment && !fence && !inMatter
            var isFenceLine = false
            var lineIndent = /^[ \t]*/.exec(line)[0].replace(/\t/g, '    ').length
            var lineIsBlank = /^\s*$/.test(line)
            if (!startsInComment && !inMatter){
                var quote = quoteOf(line)
                // The quote a fence was opened in has ended: so has the fence, and this line is read afresh.
                if (fence && quote.depth < fence.depth) fence = null
                // The list item a fence was opened in has ended (a line less indented than the fence's own): so has the fence.
                if (fence && fence.inList && !lineIsBlank && lineIndent < fence.indent) fence = null
                var fenceMatch = FENCE.exec(quote.inner)
                var indentedCodeLine = quote.depth === 0 && !lineIsBlank && lineIndent >= 4 && !inList && (prevLineBlank || inIndentedCode)
                if (fence){
                    isFenceLine = true
                    if (quote.depth === fence.depth && fenceMatch && fenceMatch[1].charAt(0) === fence.char && fenceMatch[1].length >= fence.length &&
                        fenceMatch[2].trim() === '') fence = null
                } else if (!indentedCodeLine && fenceMatch && !(fenceMatch[1].charAt(0) === '`' && fenceMatch[2].indexOf('`') >= 0)){
                    // A backtick fence's info string cannot hold a backtick: ```a``` is inline code on one line, not a fence.
                    fence = { char: fenceMatch[1].charAt(0), length: fenceMatch[1].length, depth: quote.depth, inList: inList, indent: lineIndent }
                    isFenceLine = true
                }
            }
            var inFence = isFenceLine || fence !== null
            var isThematicBreak = /^ {0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/.test(line)
            var isMarker = !isThematicBreak && /^[ \t]*([-*+]|\d+[.)])[ \t]/.test(line)
            if (isMarker && (lineIndent < 4 || inList)){
                inList = true
            } else if (!lineIsBlank && lineIndent === 0 && prevLineBlank){
                // A margin line straight after list content is a lazy continuation of the item, so only a new top-level block closes the list.
                inList = false
            }
            if (!inFence){
                if (inIndentedCode){
                    // Blank lines stay inside the block; a line back at the margin ends it, before the skip below, so that line is still read.
                    if (!lineIsBlank && lineIndent < 4) inIndentedCode = false
                } else if (!lineIsBlank && lineIndent >= 4 && prevLineBlank && !inList && !startsInComment){
                    inIndentedCode = true
                }
            }
            prevLineBlank = lineIsBlank
            if (inMatter || inFence || inIndentedCode || lineIsBlank) continue
            var ranges = null
            if (inComment || line.indexOf('<!--') >= 0){
                var mask = maskLine(line, inComment)
                inComment = mask.inComment
                ranges = mask.ranges
            }
            var found = scanTags(line, syntax, ranges)
            if (!found.length) continue
            var tags = []
            var labels = []
            var dates = []
            for (var index = 0; index < found.length; index++){
                if (tags.indexOf(found[index].key) >= 0) continue
                tags.push(found[index].key)
                labels.push(found[index].label)
                var day = dateOfTag(found[index].key)
                if (day && dates.indexOf(day) < 0) dates.push(day)
            }
            out.push({ n: n, text: displayText(line), tags: tags, labels: labels, dates: dates, box: lineHead(line).box })
        }
        return out
    }

    /** segments ************************************************************************************************************************************
     * A line's display text cut into plain stretches and tags, for drawing it with the tags highlighted. The same scan as parseBody (code spans,   *
     * comments on the line, the exclude pattern), so a stored line is marked the way it was indexed. `tags`, a stored line's own keys, narrows the *
     * marks to those: the one thing a single line cannot know is a comment opened on the line above, and the index already knows what survived it. *
     * The pieces' texts joined are the input, character for character.                                                                             *
     ***********************************************************************************************************************************************/
    function segments(text, syntax, tags){
        var source = String(text == null ? '' : text)
        if (!source) return []
        var found = scanTags(source, syntax, null)
        if (Array.isArray(tags)) found = found.filter(function(tag){ return tags.indexOf(tag.key) >= 0 })
        var pieces = []
        var at = 0
        for (var index = 0; index < found.length; index++){
            var tag = found[index]
            if (tag.index > at) pieces.push({ text: source.slice(at, tag.index), kind: null })
            pieces.push({ text: tag.label, kind: kindOf(tag.label) })
            at = tag.index + tag.label.length
        }
        if (at < source.length) pieces.push({ text: source.slice(at), kind: null })
        return pieces
    }

    /** locate **************************************************************************************************************************************
     * Which line of a note, as it is NOW, is the line the index stored as (n, text): line n when it still reads the same, else the nearest line    *
     * that does - a line moves when something is typed above it - else -1, and then nothing may be written. Nearest by distance; at equal distance *
     * the line below wins, as an insertion above is the usual way a line moves. Comparing displayText means a tick in the box does not lose the    *
     * line.                                                                                                                                        *
     ***********************************************************************************************************************************************/
    function locate(lines, n, text){
        var list = Array.isArray(lines) ? lines : String(lines == null ? '' : lines).split('\n')
        var wanted = String(text == null ? '' : text)
        var start = Math.floor(Number(n))
        start = Number.isFinite(start) ? Math.min(Math.max(start, -1), list.length) : 0
        if (start >= 0 && start < list.length && displayText(list[start]) === wanted) return start
        var reach = Math.max(start, list.length - start)
        for (var distance = 1; distance <= reach; distance++){
            var below = start + distance
            if (below >= 0 && below < list.length && displayText(list[below]) === wanted) return below
            var above = start - distance
            if (above >= 0 && above < list.length && displayText(list[above]) === wanted) return above
        }
        return -1
    }

    /** locateBoxLine *******************************************************************************************************************************
     * Which line a box may be WRITTEN into: stricter than locate, because a tick changes the user's note. The candidates are only the lines        *
     * parseBody keeps (never a line in a code block, a comment or the front matter) that read `text` and carry a box, in line order.              *
     *                                                                                                                                              *
     * With `twin` ({ rank, count, lines }: the list drew this line as the rank-th of count lines alike, at the line numbers `lines`) twins that   *
     * moved are refused, never guessed. A line drawn alone (count 1) is the one candidate when there is exactly one, wherever it moved. Twins     *
     * (count above 1) are taken only while the note holds exactly count candidates at exactly the drawn line numbers: then the rank-th; else -1, *
     * for a deleted twin, a new one, a twin replaced by another or all of them shifted together alike - and also when `lines` is not known. The  *
     * review's cases: Monday's and Tuesday's `- [ ] @S standup` with Monday's block deleted must not tick Tuesday's; [Mon, Tue] become [Tue,    *
     * Wed] must not tick Wednesday's for Tuesday's.                                                                                                *
     *                                                                                                                                              *
     * Without a twin (the debug commands, an older caller): line n when it is a candidate, otherwise the one candidate there is, otherwise -1.    *
     * A -1 means the caller writes nothing, answers that the line has changed and re-reads the note, so the next list is fresh.                   *
     ***********************************************************************************************************************************************/
    function locateBoxLine(body, syntax, n, text, twin){
        var wanted = String(text == null ? '' : text)
        var candidates = parseBody(body, syntax).filter(function(line){ return line.box !== -1 && line.text === wanted })
        var rank = twin ? Math.floor(Number(twin.rank)) : NaN
        var count = twin ? Math.floor(Number(twin.count)) : NaN
        if (Number.isFinite(rank) && Number.isFinite(count) && rank >= 0 && rank < count){
            if (count === 1) return candidates.length === 1 ? candidates[0].n : -1
            var drawn = twin.lines
            if (!Array.isArray(drawn) || drawn.length !== count || candidates.length !== count) return -1
            for (var twinIndex = 0; twinIndex < count; twinIndex++){
                if (typeof drawn[twinIndex] !== 'number' || candidates[twinIndex].n !== drawn[twinIndex]) return -1
            }
            return candidates[rank].n
        }
        var start = Math.floor(Number(n))
        for (var index = 0; index < candidates.length; index++){
            if (candidates[index].n === start) return start
        }
        return candidates.length === 1 ? candidates[0].n : -1
    }

    /** setBox **************************************************************************************************************************************
     * The line with its box set to the given state - "set", never "toggle", so a repeated click is harmless. Exactly one character changes: the    *
     * one between the brackets becomes 'x' or ' '. A box already in that state (an upper-case X counts as ticked) comes back as it was, byte for   *
     * byte; a line without a box answers null and must not be written. A carriage return at the end stays where it was.                            *
     ***********************************************************************************************************************************************/
    function setBox(rawLine, checked){
        var line = String(rawLine == null ? '' : rawLine)
        var head = lineHead(withoutCarriageReturn(line))
        if (head.boxAt < 0) return null
        var current = line.charAt(head.boxAt)
        var ticked = current === 'x' || current === 'X'
        if (!!checked === ticked) return line
        return line.slice(0, head.boxAt) + (checked ? 'x' : ' ') + line.slice(head.boxAt + 1)
    }

    /** splitQueryPieces ****************************************************************************************************************************
     * The typed search split on whitespace as Joplin reads it, a double-quoted phrase being ONE piece. The same rule as splitQueryPieces in        *
     * src/ui/panel/searchTokens.js (the harness holds the two to the same source text); copied rather than required, so this file stays loadable   *
     * alone in the content scripts.                                                                                                                *
     ***********************************************************************************************************************************************/
    function splitQueryPieces(text){
        var source = String(text || '')
        var pieces = []
        var index = 0
        while (index < source.length){
            while (index < source.length && /\s/.test(source.charAt(index))) index++
            if (index >= source.length) break
            var start = index
            var quoted = false
            while (index < source.length && (quoted || !/\s/.test(source.charAt(index)))){
                if (source.charAt(index) === '"') quoted = !quoted
                index++
            }
            pieces.push(source.slice(start, index))
        }
        return pieces
    }

    // A day `delta` days from a YYYY-MM-DD, by calendar arithmetic in UTC (no time zone, no daylight saving can shift it).
    function shiftDay(iso, delta){
        var parts = iso.split('-').map(Number)
        var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + delta))
        var pad = function(value){ return String(value).padStart(2, '0') }
        return String(date.getUTCFullYear()).padStart(4, '0') + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate())
    }

    /** dateTerm ************************************************************************************************************************************
     * The day a from: or to: value names, as YYYY-MM-DD, or null when it names none (and the term then stays in the text for Joplin): YYYY-MM-DD,  *
     * YYYYMMDD, today, tomorrow, yesterday, day+N, day-N. The relative words need today's date from the caller; without a valid one they name      *
     * nothing.                                                                                                                                     *
     ***********************************************************************************************************************************************/
    function dateTerm(value, todayISO){
        var text = String(value).toLowerCase()
        if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return isCalendarDay(text) ? text : null
        if (/^\d{8}$/.test(text)){
            var dashed = text.slice(0, 4) + '-' + text.slice(4, 6) + '-' + text.slice(6, 8)
            return isCalendarDay(dashed) ? dashed : null
        }
        var today = String(todayISO == null ? '' : todayISO)
        if (!isCalendarDay(today)) return null
        if (text === 'today') return today
        if (text === 'tomorrow') return shiftDay(today, 1)
        if (text === 'yesterday') return shiftDay(today, -1)
        var relative = /^day([+-])(\d{1,5})$/.exec(text)
        if (relative) return shiftDay(today, (relative[1] === '-' ? -1 : 1) * Number(relative[2]))
        return null
    }

    // The tag term a piece is, { key, neg }, when the piece is wholly one kept tag (optionally led by '-'), else null. A quoted piece is never one.
    function tagTerm(piece, syntax){
        if (piece.indexOf('"') >= 0) return null
        var neg = piece.length > 1 && piece.charAt(0) === '-'
        var body = neg ? piece.slice(1) : piece
        var found = scanTags(body, syntax, [])
        if (found.length !== 1 || found[0].index !== 0 || found[0].label.length !== body.length) return null
        return { key: found[0].key, neg: neg }
    }

    /** parseQuery **********************************************************************************************************************************
     * The typed search split into what Joplin reads (`rest`) and what Cockpit answers from the index (`filter`). Off, or with no inline term in    *
     * it, `rest` IS the typed value, byte for byte, and filter is null: nothing about the search may change for someone who does not use inline    *
     * tags. An owned term is a whole piece (quote-aware, as Joplin splits): a tag by the syntax, optionally led by '-' (an excluded tag such as    *
     * #123 is not owned, it is Joplin's to search); from:<day>, to:<day>; box:0, box:1. Anything else - a quoted phrase, from:soon - stays in      *
     * `rest`. With an owned term present the rest is the other pieces joined by one space; `any:1` there sets filter.any and stays in the rest for *
     * Joplin, unless it is all that is left, and then the rest is empty.                                                                           *
     ***********************************************************************************************************************************************/
    function parseQuery(typed, syntax, enabled, todayISO){
        if (!enabled || typeof typed !== 'string' || !syntax || !syntax.tag) return { rest: typed, filter: null }
        var pieces = splitQueryPieces(typed)
        var filter = { tags: [], from: null, to: null, box: -1, any: false }
        var owned = 0
        var kept = []
        var sawAny = false
        for (var index = 0; index < pieces.length; index++){
            var piece = pieces[index]
            if (piece.toLowerCase() === 'any:1'){
                sawAny = true
                kept.push(piece)
                continue
            }
            var named = /^(from|to|box):(.*)$/i.exec(piece)
            if (named){
                var name = named[1].toLowerCase()
                if (name === 'box' && (named[2] === '0' || named[2] === '1')){
                    filter.box = Number(named[2])
                    owned++
                    continue
                }
                var day = name === 'box' ? null : dateTerm(named[2], todayISO)
                if (day){
                    if (name === 'from' && (filter.from === null || day > filter.from)) filter.from = day
                    if (name === 'to' && (filter.to === null || day < filter.to)) filter.to = day
                    owned++
                    continue
                }
                kept.push(piece)
                continue
            }
            var term = tagTerm(piece, syntax)
            if (term){
                if (!filter.tags.some(function(seen){ return seen.key === term.key && seen.neg === term.neg })) filter.tags.push(term)
                owned++
                continue
            }
            kept.push(piece)
        }
        if (!owned) return { rest: typed, filter: null }
        filter.any = sawAny
        var onlyAny = kept.every(function(piece){ return piece.toLowerCase() === 'any:1' })
        return { rest: onlyAny ? '' : kept.join(' '), filter: filter }
    }

    /** filterKey ***********************************************************************************************************************************
     * One string per distinct filter, whatever order its terms were typed in: what a cache key carries. '' for no filter.                          *
     ***********************************************************************************************************************************************/
    function filterKey(filter){
        if (!filter) return ''
        var tags = (filter.tags || []).map(function(term){ return (term.neg ? '-' : '') + term.key }).sort()
        return JSON.stringify([tags, filter.from || null, filter.to || null, filter.box === 0 || filter.box === 1 ? filter.box : -1, !!filter.any])
    }

    // Whether a line carries the term: the tag itself or a tag nested under it (#proj answers #proj/sub, not #project).
    function carries(line, key){
        var tags = line.tags || []
        for (var index = 0; index < tags.length; index++){
            if (tags[index] === key || tags[index].indexOf(key + '/') === 0) return true
        }
        return false
    }

    /** matchLine ***********************************************************************************************************************************
     * Whether one stored line answers the filter (brief 2.3): every positive tag term on the line, or with `any` at least one (no positive term:   *
     * this part passes); no negative term on it; when from/to are given, one of its dates inside them, both days inclusive (a line without a date  *
     * fails); when box is given, its box in that state (a line without a box fails). Matching ignores case: keys and tags are both lowercased.     *
     * `todayISO` is accepted for the contract and unused: parseQuery has already turned every relative day into a date.                            *
     ***********************************************************************************************************************************************/
    function matchLine(line, filter, todayISO){
        if (!filter) return true
        if (!line) return false
        var positives = []
        var terms = filter.tags || []
        for (var index = 0; index < terms.length; index++){
            if (terms[index].neg){
                if (carries(line, terms[index].key)) return false
            } else {
                positives.push(terms[index].key)
            }
        }
        if (positives.length){
            var hits = positives.filter(function(key){ return carries(line, key) }).length
            if (filter.any ? hits === 0 : hits !== positives.length) return false
        }
        if (filter.from || filter.to){
            var dates = line.dates || []
            var inside = dates.some(function(day){ return (!filter.from || day >= filter.from) && (!filter.to || day <= filter.to) })
            if (!inside) return false
        }
        if (filter.box === 0 || filter.box === 1){
            if (line.box !== filter.box) return false
        }
        return true
    }

    /** splitColourPair / colourPair ****************************************************************************************************************
     * A colour setting holds "<background> <text>". The two halves are split on whitespace outside parentheses, so `rgb(1, 2, 3) #fff` is two      *
     * colours, not five. colourPair sanitises each half by the rule of sanitizeColor in theme.ts (only the characters a CSS colour can hold, so a  *
     * value cannot break out of the declaration) and fills a missing half from the fallback pair.                                                  *
     ***********************************************************************************************************************************************/
    function splitColourPair(value){
        var text = String(value == null ? '' : value).trim()
        var halves = []
        var depth = 0
        var current = ''
        for (var index = 0; index < text.length; index++){
            var character = text.charAt(index)
            if (character === '(') depth++
            if (character === ')' && depth > 0) depth--
            if (/\s/.test(character) && depth === 0){
                if (current) halves.push(current)
                current = ''
                continue
            }
            current += character
        }
        if (current) halves.push(current)
        return [halves[0] || '', halves[1] || '']
    }

    // The same character rule as sanitizeColor in src/core/theme.ts.
    function safeColour(value){
        return String(value || '').replace(/[^#a-zA-Z0-9(),.%\s-]/g, '').trim()
    }

    function colourPair(value, fallback){
        var halves = splitColourPair(value)
        var spare = fallback || DEFAULT_COLOURS.hash
        return { background: safeColour(halves[0]) || spare.background, text: safeColour(halves[1]) || spare.text }
    }

    /** cssFor **************************************************************************************************************************************
     * The chip stylesheet, the one source for the panel, the editor and the viewer: the owner's padding and radius on .cockpit-itag, and a         *
     * background and text colour per kind. Each colour is sanitised again here, because the viewer hands over raw setting values; a missing one    *
     * takes the default. A tag of the kind 'other' (a pattern with another prefix) is drawn like a hash tag.                                       *
     ***********************************************************************************************************************************************/
    function cssFor(colours){
        var given = colours || {}
        var pairOf = function(kind){
            var pair = given[kind] || {}
            var spare = DEFAULT_COLOURS[kind]
            return { background: safeColour(pair.background) || spare.background, text: safeColour(pair.text) || spare.text }
        }
        var rule = function(name, pair){ return '.cockpit-itag--' + name + '{background-color:' + pair.background + ';color:' + pair.text + ';}' }
        var css = '.cockpit-itag{border-radius:5px;padding:0 2px;}'
        for (var index = 0; index < COLOUR_KINDS.length; index++) css += rule(COLOUR_KINDS[index], pairOf(COLOUR_KINDS[index]))
        return css + rule('other', pairOf('hash'))
    }

    // Two stored line lists that draw and match the same.
    function sameLines(first, second){
        if (first.length !== second.length) return false
        for (var index = 0; index < first.length; index++){
            var a = first[index]
            var b = second[index]
            if (a.n !== b.n || a.text !== b.text || a.box !== b.box) return false
            if (a.labels.length !== b.labels.length || a.dates.length !== b.dates.length) return false
            for (var tag = 0; tag < a.labels.length; tag++) if (a.labels[tag] !== b.labels[tag]) return false
            for (var day = 0; day < a.dates.length; day++) if (a.dates[day] !== b.dates[day]) return false
        }
        return true
    }

    // The parents of a nested tag, shortest first: '#a/b/c' -> ['#a', '#a/b']; a slash tag's own leading slashes are its prefix, not nesting.
    function parentsOf(tag){
        var parents = []
        var prefix = kindOf(tag) === 'slash' ? /^\/+/.exec(tag)[0].length : 1
        for (var index = prefix + 1; index < tag.length; index++){
            if (tag.charAt(index) === '/' && tag.charAt(index - 1) !== '/') parents.push(tag.slice(0, index))
        }
        return parents
    }

    // A line rebuilt from its snapshot form [n, text, labels, box], or null when any part of it is malformed.
    function lineFromSnapshot(entry){
        if (!Array.isArray(entry) || entry.length !== 4) return null
        var n = entry[0]
        var text = entry[1]
        var labels = entry[2]
        var box = entry[3]
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return null
        if (typeof text !== 'string' || text.length > TEXT_LIMIT) return null
        if (box !== -1 && box !== 0 && box !== 1) return null
        if (!Array.isArray(labels) || !labels.length) return null
        var tags = []
        var dates = []
        for (var index = 0; index < labels.length; index++){
            if (typeof labels[index] !== 'string' || !labels[index]) return null
            var key = labels[index].toLowerCase()
            if (tags.indexOf(key) >= 0) return null
            tags.push(key)
            var day = dateOfTag(key)
            if (day && dates.indexOf(day) < 0) dates.push(day)
        }
        return { n: n, text: text, tags: tags, labels: labels.slice(), dates: dates, box: box }
    }

    /** createIndex *********************************************************************************************************************************
     * The tagged lines of every note read so far, by note id, with the stamp (user_updated_time) of the version they were read from. The driver    *
     * (src/core/inlineTagIndex.ts) decides what to read; this only holds the answer and the questions asked of it.                                 *
     *                                                                                                                                              *
     *   set(id, stamp, lines)  - records a note's lines (parseBody's output; treated as immutable). An empty array records "read, nothing          *
     *                            found", so the note is not read again until its stamp moves.                                                      *
     *   drop(id), clear()      - forget one note, or all.                                                                                          *
     *   stampOf(id)            - the stamp the note was read at, or null when it was not read.                                                     *
     *   linesOf(id)            - its lines ([] when none or not read). idsWithLines() - the ids with at least one line.                            *
     *   names(kind)            - [{ key, label, count }] sorted by key: every tag of that kind (every kind when kind is not given), each nested    *
     *                            parent included (#a/b also counts under #a), label in the casing first met, count = lines carrying it.            *
     *   patchBox(id, n, checked) - sets a stored line's box after a tick Cockpit made itself, before the note is read again; true when it changed. *
     *   generation             - a number that rises when, and only when, the stored LINES change: a re-read that finds the same lines, a stamp    *
     *                            moving, a note read with nothing found do not move it. Caches keyed on it stay valid across those.                *
     *   snapshot()             - plain JSON: [[id, stamp], [id, stamp, [[n, text, labels, box], ...]], ...]; tags and dates are rebuilt on         *
     *                            restore.                                                                                                          *
     *   restore(snapshot)      - replaces the whole content with a snapshot() result and answers true; anything malformed (a wrong shape, a bad    *
     *                            line, an id twice) answers false and leaves the index exactly as it was. It never throws.                         *
     ***********************************************************************************************************************************************/
    function createIndex(){
        var entries = new Map()
        var generation = 0
        var namesCache = { generation: -1, byKind: {} }
        var idsCache = { generation: -1, ids: [] }

        function set(id, stamp, lines){
            var key = String(id)
            var next = Array.isArray(lines) ? lines : []
            var previous = entries.get(key)
            var before = previous ? previous.lines : []
            entries.set(key, { stamp: stamp === undefined ? null : stamp, lines: next })
            if (!sameLines(before, next)) generation++
        }

        function drop(id){
            var key = String(id)
            var previous = entries.get(key)
            if (!previous) return
            entries.delete(key)
            if (previous.lines.length) generation++
        }

        function clear(){
            var hadLines = false
            entries.forEach(function(entry){ if (entry.lines.length) hadLines = true })
            entries.clear()
            if (hadLines) generation++
        }

        function stampOf(id){
            var entry = entries.get(String(id))
            return entry ? entry.stamp : null
        }

        function linesOf(id){
            var entry = entries.get(String(id))
            return entry ? entry.lines : []
        }

        function idsWithLines(){
            if (idsCache.generation !== generation){
                var ids = []
                entries.forEach(function(entry, id){ if (entry.lines.length) ids.push(id) })
                idsCache = { generation: generation, ids: ids }
            }
            return idsCache.ids.slice()
        }

        function names(kind){
            if (namesCache.generation !== generation) namesCache = { generation: generation, byKind: {} }
            var cacheKey = kind || '*'
            if (!namesCache.byKind[cacheKey]){
                var byKey = new Map()
                entries.forEach(function(entry){
                    for (var index = 0; index < entry.lines.length; index++){
                        var line = entry.lines[index]
                        var seen = {}
                        for (var tag = 0; tag < line.tags.length; tag++){
                            if (kind && kindOf(line.tags[tag]) !== kind) continue
                            var label = line.labels[tag]
                            var family = parentsOf(label).concat([label])
                            for (var member = 0; member < family.length; member++){
                                var memberKey = family[member].toLowerCase()
                                if (seen[memberKey]) continue
                                seen[memberKey] = true
                                var name = byKey.get(memberKey)
                                if (!name) byKey.set(memberKey, name = { key: memberKey, label: family[member], count: 0 })
                                name.count++
                            }
                        }
                    }
                })
                namesCache.byKind[cacheKey] = Array.from(byKey.values()).sort(function(first, second){
                    return first.key < second.key ? -1 : first.key > second.key ? 1 : 0
                })
            }
            return namesCache.byKind[cacheKey].map(function(name){ return { key: name.key, label: name.label, count: name.count } })
        }

        function patchBox(id, n, checked){
            var entry = entries.get(String(id))
            if (!entry) return false
            var want = checked ? 1 : 0
            for (var index = 0; index < entry.lines.length; index++){
                var line = entry.lines[index]
                if (line.n !== n) continue
                if (line.box === -1 || line.box === want) return false
                var lines = entry.lines.slice()
                lines[index] = { n: line.n, text: line.text, tags: line.tags, labels: line.labels, dates: line.dates, box: want }
                entries.set(String(id), { stamp: entry.stamp, lines: lines })
                generation++
                return true
            }
            return false
        }

        function snapshot(){
            var notes = []
            entries.forEach(function(entry, id){
                if (!entry.lines.length){
                    notes.push([id, entry.stamp])
                    return
                }
                notes.push([id, entry.stamp, entry.lines.map(function(line){ return [line.n, line.text, line.labels.slice(), line.box] })])
            })
            return notes
        }

        function restore(data){
            try {
                if (!Array.isArray(data)) return false
                var next = new Map()
                for (var index = 0; index < data.length; index++){
                    var item = data[index]
                    if (!Array.isArray(item) || (item.length !== 2 && item.length !== 3)) return false
                    var id = item[0]
                    var stamp = item[1]
                    if (typeof id !== 'string' || !id || next.has(id)) return false
                    if (stamp !== null && (typeof stamp !== 'number' || !Number.isFinite(stamp))) return false
                    var lines = []
                    if (item.length === 3){
                        if (!Array.isArray(item[2]) || !item[2].length) return false
                        for (var line = 0; line < item[2].length; line++){
                            var rebuilt = lineFromSnapshot(item[2][line])
                            if (!rebuilt) return false
                            lines.push(rebuilt)
                        }
                    }
                    next.set(id, { stamp: stamp, lines: lines })
                }
                var hadLines = false
                entries.forEach(function(entry){ if (entry.lines.length) hadLines = true })
                var hasLines = false
                next.forEach(function(entry){ if (entry.lines.length) hasLines = true })
                entries = next
                if (hadLines || hasLines) generation++
                return true
            } catch (error) {
                return false
            }
        }

        return {
            set: set,
            drop: drop,
            clear: clear,
            stampOf: stampOf,
            linesOf: linesOf,
            idsWithLines: idsWithLines,
            names: names,
            patchBox: patchBox,
            get generation(){ return generation },
            snapshot: snapshot,
            restore: restore,
        }
    }

    return {
        DEFAULT_TAG_REGEX: DEFAULT_TAG_REGEX,
        DEFAULT_EXCLUDE_REGEX: DEFAULT_EXCLUDE_REGEX,
        DEFAULT_COLOURS: DEFAULT_COLOURS,
        RULES_REVISION: RULES_REVISION,
        SCAN_LIMIT: SCAN_LIMIT,
        isRegexSafe: isRegexSafe,
        compile: compile,
        kindOf: kindOf,
        parseBody: parseBody,
        segments: segments,
        displayText: displayText,
        locate: locate,
        locateBoxLine: locateBoxLine,
        setBox: setBox,
        parseQuery: parseQuery,
        filterKey: filterKey,
        matchLine: matchLine,
        splitColourPair: splitColourPair,
        colourPair: colourPair,
        cssFor: cssFor,
        createIndex: createIndex,
    }
})
