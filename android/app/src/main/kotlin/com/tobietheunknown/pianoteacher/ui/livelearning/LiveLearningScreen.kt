package com.tobietheunknown.pianoteacher.ui.livelearning

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.tobietheunknown.pianoteacher.data.model.NoteEvent
import com.tobietheunknown.pianoteacher.utils.KeySignature as MusicKeySignature
import com.tobietheunknown.pianoteacher.utils.chordDegree
import com.tobietheunknown.pianoteacher.ui.common.MiniKeyboard
import com.tobietheunknown.pianoteacher.ui.common.PlaybackDock
import com.tobietheunknown.pianoteacher.ui.common.HandMode
import com.tobietheunknown.pianoteacher.ui.common.PhraseRange
import com.tobietheunknown.pianoteacher.ui.common.fixedKeyboardRange
import com.tobietheunknown.pianoteacher.ui.common.NoteRows
import com.tobietheunknown.pianoteacher.ui.common.WrapRow
import com.tobietheunknown.pianoteacher.ui.learning.HandNotes
import com.tobietheunknown.pianoteacher.ui.learning.LearningViewModel
import com.tobietheunknown.pianoteacher.ui.learning.MeasureData
import com.tobietheunknown.pianoteacher.ui.theme.*
import com.tobietheunknown.pianoteacher.utils.HandPart
import com.tobietheunknown.pianoteacher.utils.HandRole

// File-level color palette: hoisted out of Canvas DrawScope to avoid per-frame
// allocations. Without this, each Color() literal inside the per-note forEach
// allocates ~60×/sec per dot × ~30 dots × 4 cards ≈ 7k Color objects/sec.
//
// NOTE: hand colors (melody/chords) and accent are DYNAMIC — they read through
// ActiveTheme so theme changes apply immediately without recomposition.
// Beat-strip dividers use Tokens.BorderColor / Tokens.Hairline (theme-neutral).
private val LL_LABEL_GRAY get() = TextTertiary
private val LL_MUTED_LABEL get() = TextSecondary
// Beat-strip division lines: use Tokens hairline/border instead of raw white alphas.
private val LL_BEAT_DIV_DIM   get() = Tokens.Hairline        // 5% white — subtle mid hairline
private val LL_BEAT_DIV_BRIGHT get() = Tokens.BorderColor    // 8% white — beat division lines
// Hand colors routed through ActiveTheme so color-preset changes take effect.
private val LL_MELODY_BRIGHT get() = ActiveTheme.colors.melodyColor
private val LL_MELODY_GLOW   get() = ActiveTheme.colors.melodyColor.copy(alpha = 0.25f)
private val LL_CHORD_BRIGHT  get() = ActiveTheme.colors.chordsColor
private val LL_CHORD_GLOW    get() = ActiveTheme.colors.chordsColor.copy(alpha = 0.25f)
// Accent (playhead) routed through ActiveTheme.
private val LL_PLAYHEAD_CORE get() = ActiveTheme.colors.accent
private val LL_PLAYHEAD_GLOW get() = ActiveTheme.colors.accent.copy(alpha = 0.20f)
private val LL_BG_DARK = Color(0xFF0F1218)
private val LL_DIVIDER_GRAY get() = TextMuted
private val LL_ICON_GRAY get() = TextSecondary
private val LL_KEY_WHITE get() = KeyWhite
private val LL_KEY_WHITE_SHADOW get() = KeyWhiteShadow
private val LL_KEY_BLACK get() = KeyBlack

/**
 * Apprentissage mobile — measure-by-measure cards with real data.
 *
 * MESURES · 01-04 group header, 2x2 compact MeasureCards
 * showing real melody/chord notes from the song, sticky PlaybackDock.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LiveLearningScreen(
    songId: String,
    onBack: () -> Unit,
    vm: LearningViewModel = viewModel(
        factory = LearningViewModel.Factory(LocalContext.current, songId)
    ),
) {
    val song by vm.song.collectAsState()
    val allMeasures by vm.allMeasures.collectAsState()
    val playingMeasure by vm.playingMeasureIndex.collectAsState()
    val focusedMeasure by vm.focusedMeasureIndex.collectAsState()
    val isPlaying by vm.isPlaying.collectAsState()
    val isPreviewing by vm.isPreviewing.collectAsState()
    val tempoPercent by vm.tempoPercent.collectAsState()
    val handVm by vm.playbackHand.collectAsState()
    val isMetronomeEnabled by vm.metronomeEnabled.collectAsState()
    val isLooping by vm.isLooping.collectAsState()
    val loopStart by vm.loopStart.collectAsState()
    val loopEnd by vm.loopEnd.collectAsState()
    val showDetails by vm.showDetails.collectAsState()
    val keySignature by vm.keySignature.collectAsState()
    val playbackBeat = vm.playbackBeat.collectAsState()
    val listenMode by vm.listenMode.collectAsState()
    val audioReady by vm.audioReady.collectAsState()

    var loopEditorOpen by remember { mutableStateOf(false) }

    val totalMeasures = allMeasures.size
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()

    // Auto-scroll to the group containing the playing measure.
    LaunchedEffect(playingMeasure) {
        if (playingMeasure >= 0) {
            val groupIdx = playingMeasure / 4
            val firstVisible = listState.firstVisibleItemIndex
            if (groupIdx < firstVisible) {
                listState.scrollToItem(groupIdx)
            } else {
                listState.animateScrollToItem(groupIdx)
            }
        }
    }

    val focusedMeasureData = allMeasures.getOrNull(focusedMeasure)

    Scaffold(
        containerColor = Background,
        // Keep the header below the status bar. AdaptiveNavigationFrame owns the
        // bottom navigation inset, so only the top system inset belongs here.
        contentWindowInsets = WindowInsets.statusBars,
    ) { padding ->
        BoxWithConstraints(modifier = Modifier
            .fillMaxSize()
            .padding(padding)) {
            val wideMeasureGrid = maxWidth >= 700.dp
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(bottom = 130.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, "Retour", tint = TextPrimary)
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            song?.title ?: "Sans titre",
                            color = TextPrimary,
                            fontWeight = FontWeight.Bold,
                            fontSize = 22.sp,
                            letterSpacing = (-0.02).sp,
                        )
                        val tsText = song?.timeSignature?.let { "${it.numerator}/${it.denominator}" }
                        val parts = listOfNotNull(
                            song?.let { "${it.tempo} BPM" },
                            tsText,
                            "$totalMeasures mesures",
                        )
                        Text(
                            parts.joinToString(" · "),
                            color = LL_LABEL_GRAY,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                        )
                    }
                    DetailToggle(active = showDetails, onClick = vm::toggleDetails)
                    Spacer(Modifier.width(8.dp))
                }

                Spacer(Modifier.height(8.dp))

                if (allMeasures.isEmpty()) {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text(
                            "Aucune mesure",
                            color = LL_LABEL_GRAY,
                            fontSize = 14.sp,
                        )
                    }
                } else {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(18.dp),
                    ) {
                        val groups = allMeasures.chunked(4)
                        items(groups.size) { gi ->
                            val group = groups[gi]
                            val startIdx = gi * 4 + 1
                            val endIdx = (gi * 4 + group.size).coerceAtMost(totalMeasures)
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        "MESURES",
                                        color = LL_LABEL_GRAY,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        letterSpacing = 0.08.sp,
                                    )
                                    Text(
                                        "${String.format("%02d", startIdx)}–${String.format("%02d", endIdx)}",
                                        color = LL_LABEL_GRAY,
                                        fontSize = 10.sp,
                                        fontFamily = FontFamily.Monospace,
                                        fontWeight = FontWeight.Bold,
                                    )
                                }
                                val columnCount = if (wideMeasureGrid) 4 else 2
                                val rowCount = (group.size + columnCount - 1) / columnCount
                                for (row in 0 until rowCount) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(IntrinsicSize.Max),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        for (col in 0 until columnCount) {
                                            val cellIdx = row * columnCount + col
                                            if (cellIdx < group.size) {
                                                val measure = group[cellIdx]
                                                val globalIdx = measure.globalIndex
                                                // Stabilise the click lambda so MeasureCardCompact
                                                // stays skippable across unrelated recompositions
                                                // (e.g. tempo / hand changes).
                                                val onCellClick = remember(globalIdx) {
                                                    { vm.playMeasureSingle(globalIdx) }
                                                }
                                                MeasureCardCompact(
                                                    measure = measure,
                                                    beatsPerMeasure = song?.beatsPerMeasure ?: 4.0,
                                                    isCurrent = globalIdx == focusedMeasure || globalIdx == playingMeasure,
                                                    isPlaying = isPlaying && globalIdx == playingMeasure,
                                                    playbackBeat = playbackBeat,
                                                    showDetails = showDetails,
                                                    keySignature = keySignature,
                                                    onClick = onCellClick,
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .fillMaxHeight(),
                                                )
                                            } else {
                                                Box(
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .fillMaxHeight(),
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Mini keyboard + PlaybackDock stacked at the very bottom.
            Column(modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()) {
                if (focusedMeasureData != null) {
                    // Pre-compute fixed-zoom window size across the whole
                    // song so the keyboard doesn't re-scale every measure.
                    val songRange = remember(allMeasures) {
                        val allPitches = mutableListOf<Int>()
                        val perMeasureRanges = allMeasures.mapNotNull { m ->
                            // Include BOTH melody (right) and chord (left) notes so
                            // the density vote and window size use the full song range.
                            val all = m.melodyNotes + m.chordNotes
                            if (all.isEmpty()) return@mapNotNull null
                            all.forEach { allPitches.add(it.pitch) }
                            all.minOf { it.pitch } to all.maxOf { it.pitch }
                        }
                        fixedKeyboardRange(perMeasureRanges, allPitches)
                    }
                    val activeRight = remember(focusedMeasureData) {
                        focusedMeasureData.melodyNotes.map { it.pitch }.toSet()
                    }
                    val activeLeft = remember(focusedMeasureData) {
                        focusedMeasureData.chordNotes.map { it.pitch }.toSet()
                    }
                    MiniKeyboard(
                        activeRight = activeRight,
                        activeLeft = activeLeft,
                        fixedRange = songRange.windowSemis,
                        globalAnchor = songRange.densityAnchor,
                        keySignature = keySignature,
                    )
                }
                PlaybackDock(
                    playing = isPlaying && !isPreviewing,
                    preparing = isPlaying && !audioReady,
                    onPlayPause = vm::play,
                    speed = (tempoPercent * 100).toInt(),
                    onSpeed = { pct -> vm.adjustTempo(pct / 100f - tempoPercent) },
                    handMode = when {
                        listenMode -> HandMode.LISTEN
                        handVm == com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.LEFT -> HandMode.LEFT
                        handVm == com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.RIGHT -> HandMode.RIGHT
                        else -> HandMode.BOTH
                    },
                    onHandMode = { m ->
                        when (m) {
                            HandMode.LEFT -> vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.LEFT)
                            HandMode.RIGHT -> vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.RIGHT)
                            HandMode.LISTEN -> {
                                vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.BOTH)
                                if (!listenMode) vm.toggleListenMode()
                            }
                            else -> {
                                if (listenMode) vm.toggleListenMode()
                                vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.BOTH)
                            }
                        }
                    },
                    metronome = isMetronomeEnabled,
                    onMetronome = vm::toggleMetronome,
                    loop = isLooping,
                    onLoop = vm::toggleLoop,
                    loopRange = ((loopStart ?: 0) + 1)..((loopEnd ?: 0) + 1),
                    onLoopRangeChange = { r -> vm.setLoopRange(r.first - 1, r.last - 1) },
                    loopEditorOpen = loopEditorOpen,
                    onToggleLoopEditor = { loopEditorOpen = !loopEditorOpen },
                    totalMeasures = totalMeasures.coerceAtLeast(1),
                    phrases = remember(song) {
                        val list = song?.phrases ?: emptyList()
                        var start = 1
                        list.mapIndexed { i, p ->
                            val end = start + p.length - 1
                            val r = PhraseRange(p.name.ifBlank { "Phrase ${i + 1}" }, start, end)
                            start = end + 1
                            r
                        }
                    },
                    onPrev = {
                        val tgt = (focusedMeasure - 1).coerceAtLeast(0)
                        vm.focusMeasure(tgt)
                    },
                    onNext = {
                        val tgt = (focusedMeasure + 1).coerceAtMost(totalMeasures - 1)
                        vm.focusMeasure(tgt)
                    },
                    // Recommencer: stop playback and return to the first measure.
                    onRestart = {
                        vm.stop()
                        vm.focusMeasure(0)
                    },
                )
            }
        }
    }
}

@Composable
private fun MeasureCardCompact(
    measure: MeasureData,
    beatsPerMeasure: Double,
    isCurrent: Boolean,
    isPlaying: Boolean,
    playbackBeat: State<Double>,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    showDetails: Boolean = false,
    keySignature: MusicKeySignature? = null,
) {
    val border = if (isCurrent) IndigoAccent else BorderColor
    val bg = if (isCurrent) IndigoAccent.copy(alpha = 0.08f) else SurfaceVariant
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(bg)
            .border(1.5.dp, border, RoundedCornerShape(14.dp))
            .clickable(
                role = Role.Button,
                onClickLabel = "Jouer la mesure ${measure.globalIndex + 1}",
                onClick = onClick,
            )
            .padding(10.dp),
    ) {
        Column(Modifier.fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            // Measure number (the harmony degree lives ONLY in the watermark).
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    String.format("%02d", measure.globalIndex + 1),
                    color = if (isCurrent) IndigoAccent else LL_MUTED_LABEL,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                )
            }

            HandNotesBlock(measure.melody, measure.rightRole, HandSide.RIGHT, showDetails, keySignature)
            HandNotesBlock(measure.chords, measure.leftRole, HandSide.LEFT, showDetails, keySignature)

            // Cards of a row share their height: strips line up at the bottom.
            Spacer(Modifier.weight(1f))

            // Beat strip with cyan/pink dots aligned to note startTime
            BeatStrip(
                beatsPerMeasure = beatsPerMeasure,
                isCurrent = isCurrent,
                isPlaying = isPlaying,
                melody = measure.melodyNotes,
                chords = measure.chordNotes,
                position = { playbackBeat.value / beatsPerMeasure - measure.globalIndex },
            )
        }

        // ── Combined-harmony WATERMARK ───────────────────────────────────────
        // Very top-right, discreet semi-transparent monospace, no border/box.
        // Carries the harmonic degree exclusively. "SIB Maj7/Ré · VI7".
        val harmony = measure.harmony
        if (harmony != null) {
            val text = harmony.degree?.let { "${harmony.label} · $it" } ?: harmony.label
            Text(
                text,
                color = LL_MUTED_LABEL.copy(alpha = 0.55f),
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Bold,
                fontFamily = FontFamily.Monospace,
                letterSpacing = 0.3.sp,
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .fillMaxWidth(0.68f)
                    .wrapContentWidth(Alignment.End),
            )
        }
    }
}

/** Which hand a role badge belongs to (color resolved at render via theme tokens). */
private enum class HandSide { RIGHT, LEFT }

/**
 * One hand on a measure card. Without Détail, chords (struck or broken),
 * ostinatos and pedals are named by a badge and only the other notes are
 * written. With Détail, every note is written below the badges.
 */
@Composable
private fun HandNotesBlock(
    notes: HandNotes,
    role: HandRole?,
    hand: HandSide,
    showDetails: Boolean,
    keySignature: MusicKeySignature?,
) {
    val tone = handSideColor(hand)
    val isNamed = notes.summary.isNotEmpty() && notes.summary.all { it is HandPart.Chord }
    Column(
        modifier = Modifier.fillMaxWidth().heightIn(min = 18.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (role != null && !isNamed) {
            HandRoleBadge(role, tone)
        } else {
            // Neighbouring badges share a line.
            val badges = mutableListOf<HandPart.Chord>()
            notes.summary.forEachIndexed { i, part ->
                when (part) {
                    is HandPart.Chord -> {
                        badges += part
                        if (notes.summary.getOrNull(i + 1) !is HandPart.Chord) {
                            val line = badges.toList()
                            badges.clear()
                            WrapRow(4.dp) { line.forEach { ChordBadge(it.label, it.repetitions, tone) } }
                        }
                    }
                    is HandPart.Notes -> if (!showDetails) NoteRows(part.rows, tone, keySignature)
                }
            }
        }
        if (showDetails) NoteRows(notes.rows, tone, keySignature)
    }
}

@Composable
private fun handSideColor(hand: HandSide): Color =
    if (hand == HandSide.RIGHT) CyanMelody else PinkChords

/** Small "Détail" pill toggle in the header — ON writes every note,
 *  OFF names chords instead. */
@Composable
private fun DetailToggle(active: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(50))
            .background(if (active) IndigoAccent else SurfaceVariant)
            .border(1.dp, if (active) IndigoAccent else BorderColor, RoundedCornerShape(50))
            .clickable(
                role = Role.Button,
                onClickLabel = if (active) "Masquer le détail" else "Afficher le détail",
                onClick = onClick,
            )
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        Text(
            "Détail",
            color = if (active) MaterialTheme.colorScheme.onPrimary else TextSecondary,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
private fun HandRoleBadge(role: HandRole, tone: Color) {
    when (role) {
        is HandRole.Ostinato -> {
            val chord = role.chordLabel
            if (chord != null) {
                ChordBadge(chord, role.chordReps, tone)
            } else if (role.ostinato != null) {
                val motif = role.ostinato.motifLabels.joinToString("·")
                val times = role.ostinato.repetitions
                RoleBadge(motif, "Ostinato $motif, joué $times fois", tone, times) { OstinatoGlyph(tone) }
            }
        }
        is HandRole.Pedal -> {
            val (label, octave) = role.pedal
            RoleBadge(
                label = if (octave) "$label · 8va" else label,
                description = "Pédale $label${if (octave) " à l’octave" else ""}, note tenue ou répétée",
                tone = tone,
            ) { PedalGlyph(tone) }
        }
    }
}

@Composable
private fun ChordBadge(label: String, repetitions: Int, tone: Color) =
    RoleBadge(label, "Accord $label", tone, repetitions) { ChordGlyph(tone) }

/**
 * Framed badge shared by chords, ostinatos and pedals: the icon says which one
 * it is, the text only names it. [description] spells it out for TalkBack.
 */
@Composable
private fun RoleBadge(
    label: String,
    description: String,
    tone: Color,
    repetitions: Int = 1,
    glyph: @Composable () -> Unit,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier = Modifier
                .weight(1f, fill = false)
                .clip(RoundedCornerShape(8.dp))
                .background(tone.copy(alpha = 0.14f))
                .border(2.dp, tone, RoundedCornerShape(8.dp))
                .clearAndSetSemantics { contentDescription = description }
                .padding(horizontal = 8.dp, vertical = 3.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            glyph()
            Text(
                label,
                color = tone, fontSize = 11.sp, fontWeight = FontWeight.Bold,
                letterSpacing = 0.2.sp, maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            )
        }
        if (repetitions > 1) {
            Text("×$repetitions", color = tone, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        }
    }
}

// Stacked note heads on one stem — reads as a chord.
@Composable
private fun ChordGlyph(tone: Color) {
    Canvas(modifier = Modifier.size(width = 11.dp, height = 14.dp)) {
        val head = Size(7.2.dp.toPx(), 3.dp.toPx())
        val stemX = 9.dp.toPx()
        drawLine(
            tone, Offset(stemX, 12.dp.toPx()), Offset(stemX, 1.dp.toPx()),
            strokeWidth = 1.2.dp.toPx(), cap = androidx.compose.ui.graphics.StrokeCap.Round,
        )
        for (y in listOf(4, 8, 12)) {
            drawOval(tone, Offset(1.8.dp.toPx(), y.dp.toPx() - head.height / 2), head)
        }
    }
}

// Repeating-wave glyph — reads as "ostinato" (a motif looping).
@Composable
private fun OstinatoGlyph(tone: Color) {
    Canvas(modifier = Modifier.size(width = 16.dp, height = 12.dp)) {
        val w = size.width
        fun wave(yMid: Float, alpha: Float) {
            val path = androidx.compose.ui.graphics.Path()
            val amp = 2.dp.toPx()
            val seg = w / 6f
            path.moveTo(seg * 0.3f, yMid)
            var x = seg * 0.3f
            var up = true
            while (x < w) {
                val cx = x + seg / 2f
                val cy = if (up) yMid - amp else yMid + amp
                path.quadraticTo(cx, cy, x + seg, yMid)
                x += seg; up = !up
            }
            drawPath(path, tone.copy(alpha = alpha),
                style = androidx.compose.ui.graphics.drawscope.Stroke(width = 1.4.dp.toPx()))
        }
        wave(size.height * 0.58f, 1f)
        wave(size.height * 0.83f, 0.5f)
    }
}

// Sustained-line glyph for a pédale (a single long held tone): dot + line.
@Composable
private fun PedalGlyph(tone: Color) {
    Canvas(modifier = Modifier.size(width = 16.dp, height = 12.dp)) {
        val midY = size.height / 2f
        drawCircle(tone, radius = 2.dp.toPx(), center = Offset(3.dp.toPx(), midY))
        drawLine(
            tone, Offset(5.dp.toPx(), midY), Offset(15.dp.toPx(), midY),
            strokeWidth = 1.6.dp.toPx(), cap = androidx.compose.ui.graphics.StrokeCap.Round,
        )
    }
}

@Composable
private fun BeatStrip(
    beatsPerMeasure: Double,
    isCurrent: Boolean,
    isPlaying: Boolean,
    melody: List<NoteEvent>,
    chords: List<NoteEvent>,
    position: () -> Double,
) {
    // Two-row visible track: cyan dots on top, pink dots on bottom, with
    // a thicker divider mid-line and brighter dots.
    Box(modifier = Modifier
        .fillMaxWidth()
        .height(22.dp)) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            val cyanY = h * 0.30f
            val pinkY = h * 0.70f
            val midY = h / 2f
            // Middle hairline divider
            drawRect(
                color = LL_BEAT_DIV_DIM,
                topLeft = Offset(0f, midY - 0.5f),
                size = Size(w, 1f),
            )
            // Beat division lines (N-1) — taller, brighter
            for (i in 1 until kotlin.math.ceil(beatsPerMeasure).toInt()) {
                val x = (w * i / beatsPerMeasure).toFloat()
                drawRect(
                    color = LL_BEAT_DIV_BRIGHT,
                    topLeft = Offset(x - 0.5f, 0f),
                    size = Size(1f, h),
                )
            }

            val measureBeats = beatsPerMeasure.toDouble()
            val measureStart = (melody + chords).firstOrNull()?.startTime?.let {
                (it / measureBeats).toInt() * measureBeats
            } ?: 0.0

            // Melody dots — top row, bigger + glow
            melody.forEach { n ->
                val frac = ((n.startTime - measureStart) / measureBeats).coerceIn(0.0, 1.0)
                val x = w * frac.toFloat()
                drawCircle(color = LL_MELODY_GLOW, radius = 7f, center = Offset(x, cyanY))
                drawCircle(color = LL_MELODY_BRIGHT, radius = 4f, center = Offset(x, cyanY))
            }
            // Chord dots — bottom row
            chords.forEach { n ->
                val frac = ((n.startTime - measureStart) / measureBeats).coerceIn(0.0, 1.0)
                val x = w * frac.toFloat()
                drawCircle(color = LL_CHORD_GLOW, radius = 7f, center = Offset(x, pinkY))
                drawCircle(color = LL_CHORD_BRIGHT, radius = 4f, center = Offset(x, pinkY))
            }
        }
        // Accent line scrubbing across the strip. Its own canvas, so that only the
        // line is repainted at every frame.
        if (isCurrent && isPlaying) {
            Canvas(modifier = Modifier.fillMaxSize().graphicsLayer()) {
                val px = size.width * position().coerceIn(0.0, 1.0).toFloat()
                drawRect(
                    color = LL_PLAYHEAD_GLOW,
                    topLeft = Offset(px - 6f, 0f),
                    size = Size(12f, size.height),
                )
                drawRect(
                    color = LL_PLAYHEAD_CORE,
                    topLeft = Offset(px - 1f, 0f),
                    size = Size(2f, size.height),
                )
            }
        }
    }
}
