package com.example.composepreviewsample

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Pine = Color(0xFF183E35)
private val Moss = Color(0xFFBCD9AE)
private val Cream = Color(0xFFF6F4E9)

@Composable
fun TrailScreen(darkTheme: Boolean = false) {
    val colors = if (darkTheme) {
        darkColorScheme(
            primary = Moss,
            background = Color(0xFF122820),
            surface = Color(0xFF203A30),
            onBackground = Color(0xFFF2F2E4),
            onSurface = Color(0xFFF2F2E4),
        )
    } else {
        lightColorScheme(
            primary = Pine,
            background = Cream,
            surface = Color(0xFFFFFFFF),
            onBackground = Color(0xFF18352C),
            onSurface = Color(0xFF18352C),
        )
    }

    MaterialTheme(colorScheme = colors) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 20.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("FIELD NOTES  /  01", color = MaterialTheme.colorScheme.onBackground, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.5.sp)
                Text("THE GREAT OUTDOORS", color = MaterialTheme.colorScheme.onBackground, fontSize = 10.sp, letterSpacing = 1.sp)
            }
            Spacer(Modifier.height(20.dp))
            Text("A little closer\nto the clouds.", color = MaterialTheme.colorScheme.onBackground, fontFamily = FontFamily.Serif, fontSize = 32.sp, lineHeight = 34.sp)
            Spacer(Modifier.height(8.dp))
            Text("A good day to take the scenic route.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onBackground.copy(alpha = 0.7f))
            Spacer(Modifier.height(18.dp))

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(18.dp))
                    .padding(12.dp),
            ) {
                TrailIllustration()
                Spacer(Modifier.height(14.dp))
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("TRAIL OF THE DAY", color = MaterialTheme.colorScheme.primary, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp)
                    Text("MODERATE", color = MaterialTheme.colorScheme.primary, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                }
                Spacer(Modifier.height(5.dp))
                Text("Pine Ridge Loop", color = MaterialTheme.colorScheme.onSurface, fontFamily = FontFamily.Serif, fontSize = 23.sp, lineHeight = 27.sp)
                Spacer(Modifier.height(4.dp))
                Text("A quiet climb with a view worth keeping.", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f))
                Spacer(Modifier.height(14.dp))
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                    TrailStat("DISTANCE", "4.8 mi")
                    TrailStat("TIME", "2.5 hrs")
                    TrailStat("ELEVATION", "1,240 ft")
                }
            }
        }
    }
}

@Composable
private fun TrailStat(label: String, value: String) {
    Column {
        Text(label, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.55f))
        Spacer(Modifier.height(3.dp))
        Text(value, color = MaterialTheme.colorScheme.onSurface, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun TrailIllustration() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(125.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(Color(0xFFCCDFCD), RoundedCornerShape(11.dp)),
    ) {
        Canvas(Modifier.fillMaxSize()) {
            drawCircle(Color(0xFFF8E7B8), radius = size.height * 0.17f, center = Offset(size.width * 0.76f, size.height * 0.25f))
            val distant = Path().apply {
                moveTo(0f, size.height * 0.76f)
                lineTo(size.width * 0.31f, size.height * 0.19f)
                lineTo(size.width * 0.62f, size.height * 0.76f)
                lineTo(size.width * 0.77f, size.height * 0.45f)
                lineTo(size.width, size.height * 0.83f)
                lineTo(size.width, size.height)
                lineTo(0f, size.height)
                close()
            }
            drawPath(distant, Color(0xFF83A994))
            val foreground = Path().apply {
                moveTo(0f, size.height * 0.87f)
                quadraticTo(size.width * 0.25f, size.height * 0.49f, size.width * 0.5f, size.height * 0.85f)
                quadraticTo(size.width * 0.76f, size.height * 0.55f, size.width, size.height * 0.79f)
                lineTo(size.width, size.height)
                lineTo(0f, size.height)
                close()
            }
            drawPath(foreground, Color(0xFF356B56))
        }
    }
}

@Preview(name = "Light", widthDp = 360, heightDp = 520, showBackground = true)
@Composable
private fun TrailScreenLightPreview() {
    TrailScreen()
}

@Preview(name = "Dark", widthDp = 360, heightDp = 520, showBackground = true)
@Composable
private fun TrailScreenDarkPreview() {
    TrailScreen(darkTheme = true)
}
