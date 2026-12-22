package com.tobietheunknown.pianoteacher.ui.learning

import android.app.Activity
import android.content.res.Configuration
import android.view.WindowManager
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import com.tobietheunknown.pianoteacher.data.model.NoteEvent
import com.tobietheunknown.pianoteacher.ui.common.PlaybackHand
import com.tobietheunknown.pianoteacher.ui.theme.*
import com.tobietheunknown.pianoteacher.utils.KeySignature as MusicKeySignature
import com.tobietheunknown.pianoteacher.utils.midiToFrench
import com.tobietheunknown.pianoteacher.ui.common.NoteRows
import com.tobietheunknown.pianoteacher.utils.ChordInfo
import com.tobietheunknown.pianoteacher.utils.ClefMode
import com.tobietheunknown.pianoteacher.utils.breakIntoSystems
import com.tobietheunknown.pianoteacher.utils.comfortableWidth

private val SCORE_MARGIN = 6.dp
private val MIN_LINE_SPACING = 4.dp

// ─── Main screen ─────────────────────────────────────────────────────────────

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LearningScreen(
    songId: String,
    onBack: () -> Unit,
    vm: LearningViewModel = viewModel(
        factory = LearningViewModel.Factory(LocalContext.current, songId)
    )
) {
    val configuration = LocalConfiguration.current
    val isLandscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE

    // Full immersive mode for landscape
    val context = LocalContext.current
    val window = (context as? Activity)?.window
    DisposableEffect(isLandscape) {
        if (isLandscape && window != null) {
            WindowCompat.setDecorFitsSystemWindows(window, false)
            val controller = WindowInsetsControllerCompat(window, window.decorView)
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
            window.setFlags(
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
            )
        }
        onDispose {
            if (window != null) {
                WindowCompat.setDecorFitsSystemWindows(window, true)
                val controller = WindowInsetsControllerCompat(window, window.decorView)
                controller.show(WindowInsetsCompat.Type.systemBars())
                window.clearFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
            }
        }
    }

    val song by vm.song.collectAsState()
    val sections by vm.sections.collectAsState()
    val allMeasures by vm.allMeasures.collectAsState()
    val isPlaying by vm.isPlaying.collectAsState()
    val isPreviewing by vm.isPreviewing.collectAsState()
    val playingMeasure by vm.playingMeasureIndex.collectAsState()
    val focusedMeasure by vm.focusedMeasureIndex.collectAsState()
    val hand by vm.playbackHand.collectAsState()
    val tempoPercent by vm.tempoPercent.collectAsState()
    val isLooping by vm.isLooping.collectAsState()
    val loopStart by vm.loopStart.collectAsState()
    val loopEnd by vm.loopEnd.collectAsState()
    val showDetails by vm.showDetails.collectAsState()
    val showOctaves by vm.showOctaves.collectAsState()
    val keySignature by vm.keySignature.collectAsState()
    val isMetronomeEnabled by vm.metronomeEnabled.collectAsState()
    val clefMode by vm.clefMode.collectAsState()
    val pressedKeys by vm.pressedKeys.collectAsState()
    val waitMode by vm.waitMode.collectAsState()
    val listenMode by vm.listenMode.collectAsState()
    val audioReady by vm.audioReady.collectAsState()
    val score by vm.score.collectAsState()
    val playbackBeat = vm.playbackBeat.collectAsState()

    // Dialog states
    var showRenameSongDialog by remember { mutableStateOf(false) }
    var showRenamePhraseDialog by remember { mutableStateOf<Int?>(null) }
    var showSplitDialog by remember { mutableStateOf<Int?>(null) }

    // One item per line of the score.
    val scoreState = rememberLazyListState()

    val focusedMeasureData = allMeasures.getOrNull(focusedMeasure)

    // Fixed-zoom window size across the whole song so the bottom keyboard
    // doesn't re-scale every time the focused measure changes — same logic
    // as the Apprentissage screen.
    val keyboardRange = remember(allMeasures) {
        val allPitches = mutableListOf<Int>()
        val perMeasureRanges = allMeasures.mapNotNull { m ->
            // Include BOTH melody (right) and chord (left) notes so the
            // density vote and window size account for the full song range.
            val all = m.melodyNotes + m.chordNotes
            if (all.isEmpty()) return@mapNotNull null
            all.forEach { allPitches.add(it.pitch) }
            all.minOf { it.pitch } to all.maxOf { it.pitch }
        }
        com.tobietheunknown.pianoteacher.ui.common.fixedKeyboardRange(perMeasureRanges, allPitches)
    }
    val activeRightPitches = remember(focusedMeasureData) {
        focusedMeasureData?.melodyNotes?.map { it.pitch }?.toSet() ?: emptySet()
    }
    val activeLeftPitches = remember(focusedMeasureData) {
        focusedMeasureData?.chordNotes?.map { it.pitch }?.toSet() ?: emptySet()
    }

    val messages = remember { SnackbarHostState() }
    Scaffold(
        containerColor = Background,
        snackbarHost = { SnackbarHost(messages) },
        topBar = {
            if (!isLandscape) {
                Column {
                    TopAppBar(
                        title = {
                            Column(
                                modifier = Modifier.clickable(
                                    role = Role.Button,
                                    onClickLabel = "Renommer le morceau",
                                ) { showRenameSongDialog = true }
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        "PARTITION",
                                        color = IndigoAccent,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                        letterSpacing = 0.9.sp,
                                    )
                                    Text(
                                        song?.title ?: "",
                                        modifier = Modifier.weight(1f),
                                        fontWeight = FontWeight.Bold,
                                        color = TextPrimary,
                                        fontSize = 18.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                // Dot-separated metadata mirroring web partition header
                                val keySigText = keySignature?.name
                                val tsText = song?.timeSignature?.let { "${it.numerator}/${it.denominator}" }
                                val parts = listOfNotNull(
                                    song?.let { "${it.totalMeasures} mesures" },
                                    keySigText,
                                    song?.let { "${it.tempo} BPM" },
                                    tsText,
                                )
                                Text(
                                    parts.joinToString("  ·  "),
                                    fontSize = 11.sp,
                                    color = TextSecondary,
                                    fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        },
                        navigationIcon = {
                            IconButton(onClick = onBack) {
                                Icon(Icons.AutoMirrored.Filled.ArrowBack, "Retour", tint = TextPrimary)
                            }
                        },
                        actions = {
                            TextButton(onClick = vm::cycleClefMode) {
                                Text(
                                    when (clefMode) {
                                        ClefMode.STANDARD -> "Sol+Fa"
                                        ClefMode.TREBLE_X2 -> "Sol×2"
                                        ClefMode.AUTO -> "Auto"
                                    },
                                    color = IndigoAccent,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            TextButton(onClick = vm::toggleOctaves) {
                                Text(
                                    "Oct",
                                    color = if (showOctaves) IndigoAccent else TextTertiary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            TextButton(onClick = vm::toggleDetails) {
                                Text(
                                    "Détails",
                                    color = if (showDetails) IndigoAccent else TextTertiary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        },
                        colors = TopAppBarDefaults.topAppBarColors(containerColor = Surface)
                    )
                }
            }
        },
        bottomBar = {
            if (allMeasures.isNotEmpty()) {
                Column {
                    com.tobietheunknown.pianoteacher.ui.common.MiniKeyboard(
                        activeRight = activeRightPitches,
                        activeLeft = activeLeftPitches,
                        fixedRange = keyboardRange.windowSemis,
                        globalAnchor = keyboardRange.densityAnchor,
                        keySignature = keySignature,
                    )

                    // Shared PlaybackDock (same look as the web app)
                    var loopEditorOpen by remember { mutableStateOf(false) }
                    com.tobietheunknown.pianoteacher.ui.common.PlaybackDock(
                        playing = isPlaying && !isPreviewing,
                        preparing = isPlaying && !audioReady,
                        onPlayPause = vm::play,
                        speed = (tempoPercent * 100).toInt(),
                        onSpeed = { pct ->
                            val newTempo = pct / 100f
                            vm.adjustTempo(newTempo - tempoPercent)
                        },
                        handMode = when {
                            listenMode -> com.tobietheunknown.pianoteacher.ui.common.HandMode.LISTEN
                            hand == com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.LEFT -> com.tobietheunknown.pianoteacher.ui.common.HandMode.LEFT
                            hand == com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.RIGHT -> com.tobietheunknown.pianoteacher.ui.common.HandMode.RIGHT
                            else -> com.tobietheunknown.pianoteacher.ui.common.HandMode.BOTH
                        },
                        onHandMode = { m ->
                            when (m) {
                                com.tobietheunknown.pianoteacher.ui.common.HandMode.LEFT -> {
                                    vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.LEFT)
                                }
                                com.tobietheunknown.pianoteacher.ui.common.HandMode.RIGHT -> {
                                    vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.RIGHT)
                                }
                                com.tobietheunknown.pianoteacher.ui.common.HandMode.LISTEN -> {
                                    // Force BOTH (so vm doesn't auto-disable listen) then enable listen.
                                    vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.BOTH)
                                    if (!listenMode) vm.toggleListenMode()
                                }
                                else -> {
                                    // BOTH — clear listen if it was on.
                                    if (listenMode) vm.toggleListenMode()
                                    vm.setHand(com.tobietheunknown.pianoteacher.ui.common.PlaybackHand.BOTH)
                                }
                            }
                        },
                        metronome = isMetronomeEnabled,
                        onMetronome = vm::toggleMetronome,
                        loop = isLooping,
                        onLoop = vm::toggleLoop,
                        // vm loop indices are 0-based; the dock displays 1-based measure numbers.
                        loopRange = ((loopStart ?: 0) + 1)..((loopEnd ?: 0) + 1),
                        onLoopRangeChange = { r -> vm.setLoopRange(r.first - 1, r.last - 1) },
                        loopEditorOpen = loopEditorOpen,
                        onToggleLoopEditor = { loopEditorOpen = !loopEditorOpen },
                        totalMeasures = allMeasures.size,
                        phrases = remember(song) {
                            val list = song?.phrases ?: emptyList()
                            var start = 1
                            list.mapIndexed { i, p ->
                                val end = start + p.length - 1
                                val r = com.tobietheunknown.pianoteacher.ui.common.PhraseRange(
                                    p.name.ifBlank { "Phrase ${i + 1}" }, start, end,
                                )
                                start = end + 1
                                r
                            }
                        },
                        onPrev = vm::focusPreviousMeasure,
                        onNext = vm::focusNextMeasure,
                        // Recommencer: stop playback and return to the first measure.
                        onRestart = {
                            vm.stop()
                            vm.focusMeasure(0)
                        },
                    )

                }
            }
        }
    ) { padding ->
        when {
            song == null -> Box(
                modifier = Modifier.fillMaxSize().padding(padding),
                contentAlignment = Alignment.Center
            ) { CircularProgressIndicator(color = IndigoAccent) }

            song!!.phrases.isEmpty() -> Box(
                modifier = Modifier.fillMaxSize().padding(padding),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Default.MusicOff, null, modifier = Modifier.size(48.dp), tint = TextMuted)
                    Spacer(Modifier.height(12.dp))
                    Text("Aucune phrase trouvée", color = TextTertiary, fontWeight = FontWeight.Medium)
                    Spacer(Modifier.height(4.dp))
                    Text("Supprime ce morceau et réimporte-le", fontSize = 12.sp, color = TextMuted)
                }
            }

            else -> BoxWithConstraints(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
            ) {
                val meter = song!!.meter
                val context = LocalContext.current
                var perLine by remember { mutableIntStateOf(ThemePrefs.getMeasuresPerLine(context)) }
                val pageWidth = maxWidth - SCORE_MARGIN * 2
                val firstHeader = sheetHeaderWidth(keySignature, meter)
                val header = sheetHeaderWidth(keySignature, null)
                val normalSpacing = if (isLandscape && maxHeight < 480.dp) 8.dp else 9.dp
                // A chosen number of measures shrinks the staves until they fit.
                val lineSpacing = remember(score, keySignature, meter, pageWidth, normalSpacing, perLine) {
                    if (perLine == 0) normalSpacing
                    else (pageWidth / comfortableWidth(score, firstHeader, header, perLine).toFloat())
                        .coerceIn(MIN_LINE_SPACING, normalSpacing)
                }
                val systems = remember(score, keySignature, meter, pageWidth, lineSpacing, perLine) {
                    breakIntoSystems(
                        score,
                        width = (pageWidth / lineSpacing).toDouble(),
                        firstHeader = firstHeader,
                        header = header,
                        maxMeasures = if (perLine > 0) perLine else if (pageWidth < 500.dp) 2 else 4,
                        exact = perLine > 0,
                    )
                }

                // Keep the line being played in view, without scrolling at every measure.
                val playingSystem = systems.indexOfFirst { playingMeasure in it.firstMeasure..it.lastMeasure }
                LaunchedEffect(playingSystem) {
                    if (playingSystem < 0) return@LaunchedEffect
                    // The setting above the score is the first item of the list.
                    val item = if (playingSystem == 0) 0 else playingSystem + 1
                    if (item < scoreState.firstVisibleItemIndex) scoreState.scrollToItem(item)
                    else scoreState.animateScrollToItem(item)
                }

                LazyColumn(
                    state = scoreState,
                    // The last lines must be able to scroll clear of the note strip.
                    contentPadding = PaddingValues(
                        start = SCORE_MARGIN, end = SCORE_MARGIN, top = 6.dp, bottom = if (isLandscape) 6.dp else 120.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    item(key = "measures-per-line") {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            ScorePdfButton(song!!, score, keySignature, messages)
                            MeasuresPerLinePicker(perLine) {
                                perLine = it
                                ThemePrefs.setMeasuresPerLine(context, it)
                            }
                        }
                    }
                    items(systems, key = { it.firstMeasure }) { system ->
                        SheetSystemRow(
                            system = system,
                            measures = score,
                            lineSpacing = lineSpacing,
                            key = keySignature,
                            meter = meter,
                            showDetails = showDetails,
                            playingMeasure = playingMeasure,
                            focusedMeasure = focusedMeasure,
                            playbackBeat = playbackBeat,
                            onMeasureClick = vm::playMeasureSingle,
                        )
                    }
                }
                // In landscape the strip would cover the only visible line.
                if (!isLandscape) {
                    NoteLabelsStrip(
                        measure = focusedMeasureData,
                        keySignature = keySignature,
                        showOctaves = showOctaves,
                        modifier = Modifier
                            .fillMaxWidth()
                            .align(Alignment.BottomCenter)
                    )
                }
            }
        }
    }

    // ─── Dialogs ──────────────────────────────────────────────────────────────

    if (showRenameSongDialog && song != null) {
        var text by remember { mutableStateOf(song!!.title) }
        AlertDialog(
            onDismissRequest = { showRenameSongDialog = false },
            title = { Text("Renommer le morceau") },
            text = {
                TextField(
                    value = text,
                    onValueChange = { text = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(onClick = { vm.renameSong(text); showRenameSongDialog = false }) { Text("OK") }
            },
            dismissButton = {
                TextButton(onClick = { showRenameSongDialog = false }) { Text("Annuler") }
            }
        )
    }

    showRenamePhraseDialog?.let { phraseIdx ->
        val phrase = song?.phrases?.getOrNull(phraseIdx)
        if (phrase != null) {
            var text by remember { mutableStateOf(phrase.name) }
            val canDelete = phraseIdx > 0 && (song?.phrases?.size ?: 0) > 1
            AlertDialog(
                onDismissRequest = { showRenamePhraseDialog = null },
                title = { Text("Renommer la phrase") },
                text = {
                    TextField(value = text, onValueChange = { text = it }, singleLine = true, modifier = Modifier.fillMaxWidth())
                },
                confirmButton = {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { vm.deletePhrase(phraseIdx); showRenamePhraseDialog = null }, enabled = canDelete) {
                            Text("Supprimer", color = if (canDelete) Error else TextTertiary)
                        }
                        TextButton(onClick = { vm.renamePhrase(phraseIdx, text); showRenamePhraseDialog = null }) { Text("OK") }
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showRenamePhraseDialog = null }) { Text("Annuler") }
                }
            )
        }
    }

    showSplitDialog?.let { globalIdx ->
        var text by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showSplitDialog = null },
            title = { Text("Diviser la phrase") },
            text = {
                Column {
                    Text("Diviser à la mesure ${globalIdx + 1}", fontSize = 14.sp)
                    Spacer(Modifier.height(8.dp))
                    TextField(
                        value = text,
                        onValueChange = { text = it },
                        singleLine = true,
                        label = { Text("Nom de la nouvelle phrase (optionnel)") },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = { vm.splitPhraseAtMeasure(globalIdx, text.ifBlank { null }); showSplitDialog = null }) { Text("Diviser") }
            },
            dismissButton = {
                TextButton(onClick = { showSplitDialog = null }) { Text("Annuler") }
            }
        )
    }
}


/** Choice of 1, 2 or 4 measures per line, or 0 to let the page decide. */
@Composable
private fun MeasuresPerLinePicker(selected: Int, onSelect: (Int) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Mesures par ligne", fontSize = 11.sp, color = TextTertiary, modifier = Modifier.padding(end = 4.dp))
        for (count in listOf(0, 1, 2, 4)) {
            val active = count == selected
            Text(
                if (count == 0) "Auto" else "$count",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = if (active) IndigoAccent else TextTertiary,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (active) IndigoAccent.copy(alpha = 0.16f) else Color.Transparent)
                    .selectable(selected = active, role = Role.RadioButton) { onSelect(count) }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            )
        }
    }
}

// ─── Timeline beat row (used in mini strip) ───────────────────────────────────

@Composable
private fun TimelineBeatRow(
    notes: List<NoteEvent>,
    color: Color,
    beatsPerMeasure: Double,
    showOctaves: Boolean,
    useFlats: Boolean = false
) {
    Row(
        modifier = Modifier.fillMaxWidth().height(20.dp),
        horizontalArrangement = Arrangement.spacedBy(1.dp)
    ) {
        for (beat in 0 until kotlin.math.ceil(beatsPerMeasure).toInt()) {
            val beatNotes = notes.filter { it.startTime.toInt() == beat }
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(2.dp))
                    .background(if (beatNotes.isNotEmpty()) color.copy(alpha = 0.18f) else Color.Transparent),
                contentAlignment = Alignment.Center
            ) {
                if (beatNotes.isNotEmpty()) {
                    Text(
                        text = midiToFrench(beatNotes.first().pitch, showOctaves, useFlats),
                        fontSize = 7.5.sp,
                        color = color,
                        maxLines = 1,
                        overflow = TextOverflow.Clip
                    )
                }
            }
        }
    }
}

// ─── Mini measure card (top portion of each combined item) ───────────────────

@Composable
private fun MiniMeasureCard(
    measure: MeasureData,
    beatsPerMeasure: Double,
    isPlaying: Boolean,
    isFocused: Boolean,
    useFlats: Boolean,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(topStart = 5.dp, topEnd = 5.dp))
            .background(
                when {
                    isPlaying -> IndigoAccent.copy(alpha = 0.18f)
                    isFocused -> Color.White.copy(alpha = 0.05f)
                    else -> Surface
                }
            )
            .border(
                width = if (isPlaying) 1.dp else if (isFocused) 0.5.dp else 0.dp,
                color = if (isPlaying) IndigoAccent else if (isFocused) Color.White.copy(alpha = 0.15f) else Color.Transparent,
                shape = RoundedCornerShape(topStart = 5.dp, topEnd = 5.dp)
            )
            .padding(horizontal = 4.dp, vertical = 3.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(
            "${measure.globalIndex + 1}",
            fontSize = 9.sp,
            color = if (isPlaying) IndigoAccent else TextMuted,
            fontWeight = if (isPlaying) FontWeight.Bold else FontWeight.Normal
        )
        Spacer(Modifier.height(2.dp))
        TimelineBeatRow(
            notes = measure.melodyNotes,
            color = CyanMelody,
            beatsPerMeasure = beatsPerMeasure,
            showOctaves = false,
            useFlats = useFlats
        )
        Spacer(Modifier.height(1.dp))
        TimelineBeatRow(
            notes = measure.chordNotes,
            color = PinkChords,
            beatsPerMeasure = beatsPerMeasure,
            showOctaves = false,
            useFlats = useFlats
        )
    }
}

// ─── Note labels strip ────────────────────────────────────────────────────────

@Composable
private fun NoteLabelsStrip(
    measure: MeasureData?,
    keySignature: MusicKeySignature?,
    showOctaves: Boolean,
    modifier: Modifier = Modifier
) {
    var expanded by remember { mutableStateOf(true) }

    Column(
        modifier = modifier.background(Background.copy(alpha = 0.94f))
    ) {
        // Header row : contenu MD/MG + bouton collapse
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                if (expanded && measure != null) {
                    if (measure.melodyNotes.isNotEmpty()) {
                        HandLabels("MD", CyanMelody, measure.melody, keySignature, showOctaves)
                    }
                    if (measure.chordNotes.isNotEmpty()) {
                        HandLabels("MG", PinkChords, measure.chords, keySignature, showOctaves) {
                            measure.chordInfo?.let { ChordChip(it) }
                        }
                    }
                }
            }
            // Bouton collapse ▼/▲
            IconButton(onClick = { expanded = !expanded }, modifier = Modifier.size(28.dp)) {
                Icon(
                    if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                    contentDescription = if (expanded) "Rétracter" else "Développer",
                    tint = Color.White.copy(alpha = 0.5f),
                    modifier = Modifier.size(16.dp)
                )
            }
        }
    }
}

/** Notes of one hand in playing order, after its label and optional chord name. */
@Composable
private fun HandLabels(
    label: String,
    color: Color,
    notes: HandNotes,
    keySignature: MusicKeySignature?,
    showOctaves: Boolean,
    chord: @Composable () -> Unit = {},
) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, fontSize = 11.sp, color = color.copy(alpha = 0.7f), fontWeight = FontWeight.Bold)
        chord()
        NoteRows(notes.rows, color, keySignature, Modifier.weight(1f), showOctaves, fontSize = 12.sp, inline = true)
    }
}

// ─── Piano keyboard — scrollable, snap on C (DO) ─────────────────────────────

private const val PIANO_MIN_OCT = 1   // C1 = MIDI 12
private const val PIANO_MAX_OCT = 8   // C8 = MIDI 96

@Composable
private fun LearningPianoKeyboard(
    activeRightPitches: Set<Int>,
    activeLeftPitches: Set<Int>,
    pressedKeys: Set<Int> = emptySet(),
    focusOctave: Int,
    isLandscape: Boolean = false,
    modifier: Modifier = Modifier
) {
    val numOctaves = PIANO_MAX_OCT - PIANO_MIN_OCT + 1
    val listState = rememberLazyListState()
    val snapBehavior = rememberSnapFlingBehavior(listState)
    // Landscape: show ~5.5 octaves at once, portrait: 2
    val octaveFrac = if (isLandscape) 0.18f else 0.5f

    LaunchedEffect(focusOctave, isLandscape) {
        val centerOffset = if (isLandscape) 2 else 0  // center in 5-octave viewport
        val idx = (focusOctave - PIANO_MIN_OCT - centerOffset).coerceIn(0, numOctaves - 1)
        listState.scrollToItem(idx)
    }

    LazyRow(
        state = listState,
        flingBehavior = snapBehavior,
        modifier = modifier,
        userScrollEnabled = true
    ) {
        items(numOctaves) { i ->
            OctaveKeys(
                cMidi = (PIANO_MIN_OCT + i) * 12,
                activeRightPitches = activeRightPitches,
                activeLeftPitches = activeLeftPitches,
                pressedKeys = pressedKeys,
                modifier = Modifier.fillParentMaxWidth(octaveFrac).fillParentMaxHeight()
            )
        }
    }
}

@Composable
private fun OctaveKeys(
    cMidi: Int,
    activeRightPitches: Set<Int>,
    activeLeftPitches: Set<Int>,
    pressedKeys: Set<Int> = emptySet(),
    modifier: Modifier = Modifier
) {
    Canvas(modifier = modifier.background(Background)) {
        val wkW = size.width / 7f
        val bkW = wkW * 0.6f
        val bkH = size.height * 7f / 12f

        // White keys: C D E F G A B  (semitones 0,2,4,5,7,9,11)
        intArrayOf(0, 2, 4, 5, 7, 9, 11).forEachIndexed { wi, semi ->
            val midi = cMidi + semi
            val color = when {
                midi in pressedKeys        -> Success            // green for MIDI input
                midi in activeRightPitches -> CyanMelody.copy(alpha = 0.52f)
                midi in activeLeftPitches  -> PinkChords.copy(alpha = 0.52f)
                else                       -> KeyWhite
            }
            drawRoundRect(color, Offset(wi * wkW + 0.5f, 0f), Size(wkW - 1f, size.height), CornerRadius(2f))
        }

        // Black keys — (semitone, rightWhiteIndex) pairs
        listOf(1 to 1, 3 to 2, 6 to 4, 8 to 5, 10 to 6).forEach { (semi, rw) ->
            val midi = cMidi + semi
            val color = when {
                midi in pressedKeys        -> Success.copy(alpha = 0.40f) // green tint, stays dark
                midi in activeRightPitches -> CyanMelody.copy(alpha = 0.18f)
                midi in activeLeftPitches  -> PinkChords.copy(alpha = 0.18f)
                else                       -> KeyBlack
            }
            val x = rw * wkW - bkW / 2f
            drawRoundRect(color, Offset(x, 0f), Size(bkW, bkH), CornerRadius(2f))
        }
    }
}


@Composable
private fun ChordChip(chordInfo: ChordInfo) {
    Text(
        chordInfo.name + (chordInfo.bassNote?.let { "/$it" } ?: "") + if (chordInfo.isArpeggio) " arp." else "",
        fontSize = 11.sp,
        color = PinkChords,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .background(PinkChords.copy(alpha = 0.12f))
            .border(1.dp, PinkChords.copy(alpha = 0.3f), RoundedCornerShape(4.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
    )
}
