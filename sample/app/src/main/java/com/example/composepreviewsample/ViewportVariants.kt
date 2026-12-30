package com.example.composepreviewsample

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp

@Composable
private fun ViewportDemo() {
    MaterialTheme {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .padding(16.dp),
        ) {
            Text("START / TOP LEFT", modifier = Modifier.align(Alignment.TopStart))
            Text("VIEWPORT DEMO", modifier = Modifier.align(Alignment.Center))
            Text("END / BOTTOM RIGHT", modifier = Modifier.align(Alignment.BottomEnd))
        }
    }
}

@Preview(name = "Narrow and tall", group = "Viewport variants", widthDp = 180, heightDp = 1600, showBackground = true)
@Composable
private fun ViewportNarrowTallPreview() {
    ViewportDemo()
}

@Preview(name = "Wide and short", group = "Viewport variants", widthDp = 1440, heightDp = 400, showBackground = true)
@Composable
private fun ViewportWideShortPreview() {
    ViewportDemo()
}

@Preview(name = "Standard", group = "Viewport variants", widthDp = 360, heightDp = 800, showBackground = true)
@Composable
private fun ViewportStandardPreview() {
    ViewportDemo()
}

@Preview(name = "Square", group = "Viewport variants", widthDp = 600, heightDp = 600, showBackground = true)
@Composable
private fun ViewportSquarePreview() {
    ViewportDemo()
}
