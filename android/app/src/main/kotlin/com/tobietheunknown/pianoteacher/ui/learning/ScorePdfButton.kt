package com.tobietheunknown.pianoteacher.ui.learning

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tobietheunknown.pianoteacher.data.model.Song
import com.tobietheunknown.pianoteacher.ui.theme.IndigoAccent
import com.tobietheunknown.pianoteacher.utils.EngravedMeasure
import com.tobietheunknown.pianoteacher.utils.KeySignature
import com.tobietheunknown.pianoteacher.utils.pdfFileName
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Asks where to save the score, writes it as a PDF, then offers to open it. */
@Composable
internal fun ScorePdfButton(song: Song, score: List<EngravedMeasure>, key: KeySignature?, messages: SnackbarHostState) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var writing by remember { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            writing = true
            val saved = withContext(Dispatchers.IO) { savePdf(context, uri, song, score, key) }
            writing = false
            if (!saved) {
                messages.showSnackbar("Le PDF n'a pas pu être enregistré")
            } else if (messages.showSnackbar("Partition enregistrée", "Ouvrir", duration = SnackbarDuration.Long) == SnackbarResult.ActionPerformed) {
                if (!openPdf(context, uri)) messages.showSnackbar("Aucune application ne peut ouvrir ce PDF")
            }
        }
    }
    TextButton(
        onClick = { launcher.launch(pdfFileName(song.title)) },
        enabled = score.isNotEmpty() && !writing,
        modifier = Modifier.semantics { contentDescription = "Exporter la partition en PDF" },
    ) {
        Icon(Icons.Default.PictureAsPdf, null, Modifier.size(16.dp), tint = IndigoAccent)
        Spacer(Modifier.width(4.dp))
        Text("PDF", color = IndigoAccent, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

private suspend fun savePdf(context: Context, uri: Uri, song: Song, score: List<EngravedMeasure>, key: KeySignature?): Boolean = try {
    val output = context.contentResolver.openOutputStream(uri) ?: throw IOException("No stream for the chosen file")
    output.use { writeScorePdf(context, song, score, key, it) }
    true
} catch (error: IOException) {
    Log.e("ScorePdf", "Could not write the score", error)
    false
}

private fun openPdf(context: Context, uri: Uri): Boolean = try {
    context.startActivity(
        Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
    )
    true
} catch (_: ActivityNotFoundException) {
    false
}
