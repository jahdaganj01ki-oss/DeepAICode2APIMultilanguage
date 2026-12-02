package com.deepaicode2api.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import java.net.HttpURLConnection
import java.net.URL
import java.net.NetworkInterface
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        setContent {
            MaterialTheme {
                GatewayScreen(
                    onStart = ::startGateway,
                    onStop = ::stopGateway,
                )
            }
        }
    }

    private fun startGateway(host: String, port: Int, adminPassword: String) {
        val intent = Intent(this, GatewayService::class.java).apply {
            action = GatewayService.ACTION_START
            putExtra(GatewayService.EXTRA_HOST, host)
            putExtra(GatewayService.EXTRA_PORT, port)
            putExtra(GatewayService.EXTRA_ADMIN_PASSWORD, adminPassword)
        }
        ContextCompat.startForegroundService(this, intent)
    }

    private fun stopGateway() {
        val intent = Intent(this, GatewayService::class.java).apply {
            action = GatewayService.ACTION_STOP
        }
        startService(intent)
    }
}

@Composable
private fun GatewayScreen(
    onStart: (String, Int, String) -> Unit,
    onStop: () -> Unit,
) {
    val context = LocalContext.current
    val prefs = remember {
        context.getSharedPreferences("gateway", Context.MODE_PRIVATE)
    }
    var lanEnabled by remember {
        mutableStateOf(prefs.getBoolean("lan", true))
    }
    var adminPassword by remember {
        mutableStateOf(prefs.getString("admin_password", null) ?: GatewayService.hex(12))
    }
    var running by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var gatewayKey by remember { mutableStateOf(prefs.getString("gateway_key", "") ?: "") }
    var manualDialog by remember { mutableStateOf(false) }

    LaunchedEffect(adminPassword) {
        prefs.edit().putString("admin_password", adminPassword).apply()
    }
    LaunchedEffect(lanEnabled) {
        prefs.edit().putBoolean("lan", lanEnabled).apply()
    }
    LaunchedEffect(Unit) {
        while (true) {
            running = withContext(Dispatchers.IO) { pingGateway() }
            delay(1500)
        }
    }

    val lanAddress = if (lanEnabled) localIpv4Address() else null
    val host = if (lanEnabled) "0.0.0.0" else "127.0.0.1"

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("DeepAICode2API", style = MaterialTheme.typography.headlineMedium)
        Text(
            if (running) "Gateway aktiv" else "Gateway gestoppt",
            color = if (running) MaterialTheme.colorScheme.primary
            else MaterialTheme.colorScheme.error,
        )

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("LAN-Zugriff")
                        Text(
                            if (lanEnabled) "0.0.0.0:10087" else "Nur auf diesem Gerät",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    Switch(checked = lanEnabled, onCheckedChange = { lanEnabled = it })
                }

                OutlinedTextField(
                    value = adminPassword,
                    onValueChange = { adminPassword = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Admin-Passwort") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                )

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = { onStart(host, 10087, adminPassword) },
                        enabled = adminPassword.isNotBlank(),
                    ) {
                        Text("Gateway starten")
                    }
                    OutlinedButton(onClick = onStop) {
                        Text("Stop")
                    }
                }
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Zugriff", style = MaterialTheme.typography.titleMedium)
                Text("Lokal: http://127.0.0.1:10087/")
                lanAddress?.let {
                    Text("LAN: http://$it:10087/")
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            context.startActivity(
                                Intent(Intent.ACTION_VIEW, Uri.parse("http://127.0.0.1:10087/")),
                            )
                        },
                    ) {
                        Text("Konsole öffnen")
                    }
                    OutlinedButton(
                        enabled = lanAddress != null,
                        onClick = {
                            lanAddress?.let {
                                context.startActivity(
                                    Intent(Intent.ACTION_VIEW, Uri.parse("http://$it:10087/")),
                                )
                            }
                        },
                    ) {
                        Text("LAN-Konsole")
                    }
                }
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Konten und Schlüssel", style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { manualDialog = true }) {
                        Text("API-Key hinzufügen")
                    }
                    OutlinedButton(
                        enabled = running,
                        onClick = {
                            val task = context as? ComponentActivity
                            task?.let {
                                android.app.AlertDialog.Builder(it)
                                    .setItems(arrayOf("Browser-Anmeldung öffnen", "Manuell eintippen")) { _, which ->
                                        if (which == 0) {
                                            it.startActivity(
                                                Intent(
                                                    Intent.ACTION_VIEW,
                                                    Uri.parse("http://127.0.0.1:10087/"),
                                                ),
                                            )
                                        } else {
                                            manualDialog = true
                                        }
                                    }
                                    .show()
                            }
                        },
                    ) {
                        Text("Browser-Anmeldung")
                    }
                }

                OutlinedButton(
                    enabled = running,
                    onClick = {
                        message = "Gateway-Key wird erstellt..."
                        createGatewayKey(
                            context,
                            adminPassword,
                            onSuccess = { key ->
                                gatewayKey = key
                                prefs.edit().putString("gateway_key", key).apply()
                                message = "Gateway-Key erstellt"
                            },
                            onError = { message = it },
                        )
                    },
                ) {
                    Text("Lokalen API-Key erstellen")
                }
                if (gatewayKey.isNotBlank()) {
                    Text("API-Key: $gatewayKey", style = MaterialTheme.typography.bodySmall)
                }
                if (message.isNotBlank()) {
                    Text(message, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }

    if (manualDialog) {
        ManualAccountDialog(
            onDismiss = { manualDialog = false },
            onSave = { name, apiKey ->
                manualDialog = false
                message = "Konto wird hinzugefügt..."
                addManualAccount(
                    context,
                    adminPassword,
                    name,
                    apiKey,
                    onSuccess = { message = "Konto hinzugefügt" },
                    onError = { message = it },
                )
            },
        )
    }
}

@Composable
private fun ManualAccountDialog(
    onDismiss: () -> Unit,
    onSave: (String, String) -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var apiKey by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("DeepAI-Konto hinzufügen") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Name") },
                    singleLine = true,
                )
                OutlinedTextField(
                    value = apiKey,
                    onValueChange = { apiKey = it },
                    label = { Text("API-Key") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = apiKey.isNotBlank(),
                onClick = { onSave(name.trim(), apiKey.trim()) },
            ) {
                Text("Hinzufügen")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Abbrechen") }
        },
    )
}

private fun pingGateway(): Boolean = try {
    val connection = URL("http://127.0.0.1:10087/health").openConnection() as HttpURLConnection
    connection.connectTimeout = 600
    connection.readTimeout = 600
    connection.responseCode == 200
} catch (_: Exception) {
    false
}

private fun localIpv4Address(): String? = try {
    NetworkInterface.getNetworkInterfaces().toList()
        .flatMap { it.inetAddresses.toList() }
        .firstOrNull { !it.isLoopbackAddress && it.hostAddress?.contains(':') == false }
        ?.hostAddress
} catch (_: Exception) {
    null
}

private fun adminPost(
    adminPassword: String,
    path: String,
    body: String,
): String {
    val connection = URL("http://127.0.0.1:10087$path").openConnection() as HttpURLConnection
    connection.requestMethod = "POST"
    connection.connectTimeout = 3000
    connection.readTimeout = 10000
    connection.doOutput = true
    connection.setRequestProperty("Content-Type", "application/json")
    connection.setRequestProperty("X-Admin-Password", adminPassword)
    connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
    val responseCode = connection.responseCode
    val stream = if (responseCode in 200..299) connection.inputStream else connection.errorStream
    val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
    if (responseCode !in 200..299) throw IllegalStateException("HTTP $responseCode: $text")
    return text
}

private fun createGatewayKey(
    context: Context,
    adminPassword: String,
    onSuccess: (String) -> Unit,
    onError: (String) -> Unit,
) {
    Thread {
        try {
            val json = adminPost(adminPassword, "/admin/api/keys", "{}")
            val key = JSONObject(json).optString("key")
            if (key.isBlank()) throw IllegalStateException("Server lieferte keinen Key")
            (context as? ComponentActivity)?.runOnUiThread { onSuccess(key) }
        } catch (error: Exception) {
            (context as? ComponentActivity)?.runOnUiThread {
                onError(error.message ?: "Key konnte nicht erstellt werden")
            }
        }
    }.start()
}

private fun addManualAccount(
    context: Context,
    adminPassword: String,
    name: String,
    apiKey: String,
    onSuccess: () -> Unit,
    onError: (String) -> Unit,
) {
    Thread {
        try {
            val body = JSONObject()
                .put("action", "manual")
                .put("api_key", apiKey)
                .put("name", name)
                .put("group", "default")
                .toString()
            adminPost(adminPassword, "/admin/api/accounts", body)
            (context as? ComponentActivity)?.runOnUiThread(onSuccess)
        } catch (error: Exception) {
            (context as? ComponentActivity)?.runOnUiThread {
                onError(error.message ?: "Konto konnte nicht hinzugefügt werden")
            }
        }
    }.start()
}
