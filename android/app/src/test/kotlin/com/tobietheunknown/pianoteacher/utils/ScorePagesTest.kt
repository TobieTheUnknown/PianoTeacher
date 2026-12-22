package com.tobietheunknown.pianoteacher.utils

import org.junit.Assert.assertEquals
import org.junit.Test

class ScorePagesTest {
    @Test
    fun `lines fill each page and none is lost`() {
        assertEquals(listOf(0..1, 2..4, 5..5), paginate(List(6) { 100f }, firstPage = 230f, otherPages = 330f, gap = 10f))
    }

    @Test
    fun `a line taller than the page stands alone`() {
        assertEquals(listOf(0..0, 1..1, 2..2), paginate(listOf(100f, 500f, 100f), firstPage = 300f, otherPages = 300f, gap = 10f))
    }

    @Test
    fun `file names keep accents but not forbidden characters`() {
        assertEquals("Été 1 2.pdf", pdfFileName("Été 1/2"))
        assertEquals("Partition.pdf", pdfFileName(" ?"))
    }
}
