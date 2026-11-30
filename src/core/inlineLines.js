/** README ******************************************************************************************************************************************
 * Pure rules for the INLINE-TAG LINES IN THE LIST (2.12, brief sections 7 and 8): which of a note's tagged lines the current view draws, on which   *
 * days, and under which row. The owner: "Inline tag lines should be shown only if filters for inline tags were typed in Cockpit search field. Or   *
 * if //duedate - show the name of note/todo in this day and this line under it. So it might be the same note on several days if it has inline     *
 * date tags for several days." Two questions, one function each, so the narrowing ("a row stays"), the drawing ("a row has lines") and the        *
 * placement can never disagree:                                                                                                                    *
 *                                                                                                                                                  *
 * WHICH LINES ARE VISIBLE (occurrencesOf). The view is { filter, dated, switches, today }: the inline filter typed into the search (parseQuery's    *
 * filter in inlineTags.js, or null), whether the header button "Dated inline tag lines" is pressed, the completed switches the view narrows its    *
 * to-dos by (completedSwitches in formats.ts: past, today, future, nodue) and the local day as YYYY-MM-DD. An OCCURRENCE is one line on one day    *
 * ({ line, day }, day null for "no day"), because a line with three dates is drawn on three days.                                                 *
 *   - A filter typed: every line matchLine accepts, on each of its dates (inside from:/to: when those are typed), or on no day when it has none.   *
 *     A ticked line follows the completed to-dos (decision 6): it is drawn only while the view's switch for the bucket of that day is on (past,   *
 *     today, future; nodue for a line without a day) - unless box: is typed, which decides alone. The button plays no part: nobody types @Slava   *
 *     to not see the lines (decision 1).                                                                                                          *
 *   - No filter, the button pressed: the lines with a date, on each of their dates. A ticked line by decision 6; a line without a box is not a    *
 *     task, so it is drawn on a day that is today or later only (decision 5); an open box on a past day is what "overdue" means and is drawn.     *
 *   - Otherwise: none.                                                                                                                             *
 *                                                                                                                                                  *
 * WHERE EACH LINE GOES (placeLines). Always under a row of its own note. The format hands over its ordinary rows - each to-do row and each note    *
 * drawn on a day (2.11's slots) - as { key, id, heading }, in drawing order, and its heading rule for a day (headingOfDay: the heading a to-do due *
 * at that day's last millisecond falls under; null for a format without days, Basic, where every line is treated as undated).                    *
 *   - A line on a day goes to that day's group: under the note's first row in that group when it has one, otherwise under a CARRIER - one row of   *
 *     the note added to that group for its lines, at the earliest of the days that put lines there.                                              *
 *   - A line on no day goes under the note's first row anywhere. A note with no row at all sends it to the Notes section (`section`), where the   *
 *     panel hangs it under the note's own row or under a carrier there. A to-do always has its row (the view shows it, or its lines are not       *
 *     asked for), so its undated lines never go to the section.                                                                                   *
 *   - Under a filter (prune), a row that hosts no line is not drawn: `kept` names the rows that host one. Without a filter every row is kept.     *
 * Each host's lines are its lines once each (a line with two dates in one group is drawn once there), sorted alphabetically by their text        *
 * (sortLines: localeCompare, base sensitivity, numeric; the line number breaks a tie).                                                            *
 *                                                                                                                                                  *
 * API                                                                                                                                              *
 *   bucketOf(day, today)            - 'past' | 'today' | 'future' for a YYYY-MM-DD day against today, 'nodue' for no day.                          *
 *   occurrencesOf(lines, view)      - [{ line, day }] the view draws, in line order then date order.                                               *
 *   visibleLines(lines, view)       - the lines with at least one occurrence, each once, in line order: "the note has lines in this view".         *
 *   sortLines(lines)                - a sorted copy.                                                                                               *
 *   twinOf(lines, line)             - { rank, count, lines }: how many of the note's lines read the same and the same way as this one, which of    *
 *                                     them it is, and the line numbers of them all, in line order - what a tick or a click carries so the host   *
 *                                     acts on the line the list drew.                                                                            *
 *   placeLines({ items, rows, headingOfDay, prune })                                                                                               *
 *       items  [{ id, isTodo, occurrences }]                                                                                                       *
 *       answer { hosted: Map rowKey -> lines, carriers: [{ id, isTodo, heading, day, lines }], section: Map id -> lines, kept: Set rowKey }        *
 *                                                                                                                                                  *
 * The very same file is require()d by the Node test harness (module.exports below) and bundled into the host by webpack (require("./inlineLines")  *
 * in formats.ts), as noteSlots.js is, so the rules are unit-tested AND drive the real panel.                                                       *
 ***************************************************************************************************************************************************/
;(function(root, factory){
    // matchLine comes from the shared rules module: the host bundle and the harness both reach it through require.
    var rules = (typeof module !== 'undefined' && module.exports) ? require('./inlineTags') : (root ? root.CockpitInlineTagRules : null)
    var api = factory(rules)
    if (typeof module !== 'undefined' && module.exports) module.exports = api        // Node test harness (require)
    if (typeof window !== 'undefined') window.CockpitInlineLines = api                // harmless webview export (unused there)
    else if (root) root.CockpitInlineLines = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function(Rules){
    'use strict'

    /** bucketOf ************************************************************************************************************************************
     * The completed-switch bucket of a day, as BaseFormat.getCompletedBucket buckets a to-do by its due: before today, today, after today, or no    *
     * day at all. YYYY-MM-DD strings order as the days do, so a string comparison is the date comparison.                                        *
     ***********************************************************************************************************************************************/
    function bucketOf(day, today){
        if (!day) return 'nodue'
        if (day < today) return 'past'
        if (day === today) return 'today'
        return 'future'
    }

    // A line's dates, each once, in order.
    function datesOf(line){
        var seen = {}
        var out = []
        var dates = (line && line.dates) || []
        for (var index = 0; index < dates.length; index++){
            if (seen[dates[index]]) continue
            seen[dates[index]] = true
            out.push(dates[index])
        }
        return out.sort()
    }

    // Whether the completed switch of a bucket is on. A view without switches shows every completed line, as a profile without quick filters does.
    function switchOn(view, bucket){
        return !view.switches || !!view.switches[bucket]
    }

    /** occurrencesOf *******************************************************************************************************************************
     * The occurrences the view draws (see WHICH LINES ARE VISIBLE above).                                                                          *
     ***********************************************************************************************************************************************/
    function occurrencesOf(lines, view){
        var out = []
        if (!view || (!view.filter && !view.dated) || !lines || !lines.length) return out
        var today = String(view.today || '')
        var filter = view.filter || null
        for (var index = 0; index < lines.length; index++){
            var line = lines[index]
            if (!line) continue
            var dates = datesOf(line)
            if (filter){
                if (!Rules.matchLine(line, filter, today)) continue
                var days = dates.filter(function(day){ return (!filter.from || day >= filter.from) && (!filter.to || day <= filter.to) })
                if (!days.length) days = [null]
                var boxTyped = filter.box === 0 || filter.box === 1
                for (var at = 0; at < days.length; at++){
                    if (!boxTyped && line.box === 1 && !switchOn(view, bucketOf(days[at], today))) continue
                    out.push({ line: line, day: days[at] })
                }
            } else {
                for (var position = 0; position < dates.length; position++){
                    var bucket = bucketOf(dates[position], today)
                    if (line.box === 1 && !switchOn(view, bucket)) continue
                    if (line.box !== 0 && line.box !== 1 && bucket === 'past') continue
                    out.push({ line: line, day: dates[position] })
                }
            }
        }
        return out
    }

    /** visibleLines ********************************************************************************************************************************
     * The lines with at least one occurrence, each once, in line order: what "this note has lines in this view" asks, and the narrowing reads.    *
     ***********************************************************************************************************************************************/
    function visibleLines(lines, view){
        return uniqueLines(occurrencesOf(lines, view).map(function(occurrence){ return occurrence.line }))
    }

    function uniqueLines(lines){
        var seen = {}
        var out = []
        for (var index = 0; index < lines.length; index++){
            var key = String(lines[index].n)
            if (seen[key]) continue
            seen[key] = true
            out.push(lines[index])
        }
        return out
    }

    /** sortLines ***********************************************************************************************************************************
     * "If several lines under one todo/note should be shown - sort them alphabetically": by the line's text, ignoring case and accents, numbers   *
     * by value; two lines with the same text keep the note's order.                                                                                *
     ***********************************************************************************************************************************************/
    function sortLines(lines){
        return (lines || []).slice().sort(function(first, second){
            return String(first.text).localeCompare(String(second.text), undefined, { numeric: true, sensitivity: 'base' }) || (first.n - second.n)
        })
    }

    /** twinOf ******************************************************************************************************************************
     * The line's TWINS: the note's lines (the index's whole list for the note, not only the visible ones) with the very same text and the same   *
     * "has a box" state - `count` of them, this one being the `rank`-th (0-based) in line order. The list draws a line with these beside its     *
     * text, and a tick or a click carries all three back, so the host finds the line the user SAW even after lines were added above it in the    *
     * editor and the index re-read the note before the list repainted: the line number alone would then name whatever sits there now. `lines` *
     * are the twins' own line numbers when drawn, rising, so the editor's lookup can refuse twins that moved rather than guess by rank (twins at *
     * Monday and Tuesday become Tuesday and Wednesday); a line without twins answers [its own n].                                              *
     ***********************************************************************************************************************************************/
    function twinOf(lines, line){
        var hasBox = function(each){ return each.box === 0 || each.box === 1 }
        var rank = 0
        var numbers = []
        for (var index = 0; index < (lines || []).length; index++){
            var other = lines[index]
            if (!other || other.text !== line.text || hasBox(other) !== hasBox(line)) continue
            numbers.push(other.n)
            if (other.n < line.n) rank++
        }
        if (numbers.indexOf(line.n) < 0){
            numbers.push(line.n)
        }
        numbers.sort(function(first, second){ return first - second })
        return { rank: rank, count: numbers.length, lines: numbers }
    }

    /** placeLines **********************************************************************************************************************************
     * Where each occurrence goes (see WHERE EACH LINE GOES above). Rows of a note in drawing order; the first row of a note in a group is the host  *
     * there. A carrier is one per note per group, at the earliest day that put a line into it.                                                    *
     ***********************************************************************************************************************************************/
    function placeLines(input){
        var items = (input && input.items) || []
        var rows = (input && input.rows) || []
        var headingOfDay = input && typeof input.headingOfDay === 'function' ? input.headingOfDay : null
        var rowsById = new Map()
        for (var index = 0; index < rows.length; index++){
            if (!rowsById.has(rows[index].id)) rowsById.set(rows[index].id, [])
            rowsById.get(rows[index].id).push(rows[index])
        }
        var hosted = new Map()
        var carriersByKey = new Map()
        var carriers = []
        var section = new Map()
        var add = function(map, key, line){
            if (!map.has(key)) map.set(key, [])
            map.get(key).push(line)
        }
        for (var at = 0; at < items.length; at++){
            var item = items[at]
            var own = rowsById.get(item.id) || []
            var occurrences = item.occurrences || []
            for (var position = 0; position < occurrences.length; position++){
                var occurrence = occurrences[position]
                if (occurrence.day && headingOfDay){
                    var heading = headingOfDay(occurrence.day)
                    var host = own.filter(function(row){ return row.heading === heading })[0]
                    if (host){
                        add(hosted, host.key, occurrence.line)
                        continue
                    }
                    var carrierKey = heading + '\u0000' + item.id
                    var carrier = carriersByKey.get(carrierKey)
                    if (!carrier){
                        carrier = { id: item.id, isTodo: !!item.isTodo, heading: heading, day: occurrence.day, lines: [] }
                        carriersByKey.set(carrierKey, carrier)
                        carriers.push(carrier)
                    }
                    if (occurrence.day < carrier.day) carrier.day = occurrence.day
                    carrier.lines.push(occurrence.line)
                } else if (own.length){
                    add(hosted, own[0].key, occurrence.line)
                } else if (!item.isTodo){
                    add(section, item.id, occurrence.line)
                }
            }
        }
        var tidy = function(map){
            map.forEach(function(lines, key){ map.set(key, sortLines(uniqueLines(lines))) })
            return map
        }
        tidy(hosted)
        tidy(section)
        for (var index2 = 0; index2 < carriers.length; index2++) carriers[index2].lines = sortLines(uniqueLines(carriers[index2].lines))
        var kept = new Set()
        for (var index3 = 0; index3 < rows.length; index3++){
            if (!(input && input.prune) || hosted.has(rows[index3].key)) kept.add(rows[index3].key)
        }
        return { hosted: hosted, carriers: carriers, section: section, kept: kept }
    }

    return {
        bucketOf: bucketOf,
        occurrencesOf: occurrencesOf,
        visibleLines: visibleLines,
        sortLines: sortLines,
        twinOf: twinOf,
        placeLines: placeLines,
    }
})
