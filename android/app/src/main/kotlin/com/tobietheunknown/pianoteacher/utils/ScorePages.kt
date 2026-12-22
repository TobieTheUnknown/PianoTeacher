package com.tobietheunknown.pianoteacher.utils

/**
 * Share out blocks of the given [heights], [gap] apart, between pages that offer
 * [firstPage] then [otherPages]. A block taller than a page gets its own.
 */
fun paginate(heights: List<Float>, firstPage: Float, otherPages: Float, gap: Float): List<IntRange> {
    val pages = mutableListOf<IntRange>()
    var from = 0
    while (from < heights.size) {
        val available = if (pages.isEmpty()) firstPage else otherPages
        var used = heights[from]
        var to = from
        while (to < heights.lastIndex && used + gap + heights[to + 1] <= available) {
            to++
            used += gap + heights[to]
        }
        pages += from..to
        from = to + 1
    }
    return pages
}

/** Name offered when saving: the title without the characters file systems refuse. */
fun pdfFileName(title: String): String =
    title.replace(Regex("""[\\/:*?"<>|\p{Cntrl}]+"""), " ").replace(Regex("\\s+"), " ").trim(' ', '.').ifEmpty { "Partition" } + ".pdf"
