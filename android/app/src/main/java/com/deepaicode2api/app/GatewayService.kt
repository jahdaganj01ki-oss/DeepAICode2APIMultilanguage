package com.deepaicode2api.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import java.io.File
import java.io.FileOutputStream
import java.security.SecureRandom

class GatewayService : Service() {
    companion object {
        const val ACTION_START = "com.deepaicode2api.app.action.START"
        const val ACTION_STOP = "com.deepaicode2api.app.action.STOP"
        const val EXTRA_HOST = "host"
        const val EXTRA_PORT = "port"
        const val EXTRA_ADMIN_PASSWORD = "admin_password"
        const val CHANNEL_ID = "deepaicode2api_gateway"
        const val NOTIFICATION_ID = 1001

        fun hex(bytes: Int): String {
            val out = CharArray(bytes * 2)
            val chars = "0123456789abcdef"
            val random = SecureRandom()
            val source = ByteArray(bytes)
            random.nextBytes(source)
            source.forEachIndexed { index, value ->
                val unsigned = value.toInt() and 0xff
                out[index * 2] = chars[unsigned ushr 4]
                out[index * 2 + 1] = chars[unsigned and 0x0f]
            }
            return String(out)
        }
    }

    private var process: Process? = null
    private var logThread: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopGateway()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        startForeground(NOTIFICATION_ID, buildNotification())
        startGateway(intent)
        return START_STICKY
    }

    private fun startGateway(intent: Intent?) {
        if (process?.isAlive == true) return

        val host = intent?.getStringExtra(EXTRA_HOST) ?: "127.0.0.1"
        val port = intent?.getIntExtra(EXTRA_PORT, 10087) ?: 10087
        val adminPassword = intent?.getStringExtra(EXTRA_ADMIN_PASSWORD).orEmpty()
        val prefs = getSharedPreferences("gateway", MODE_PRIVATE)
        val masterKey = prefs.getString("master_key", null) ?: hex(32).also {
            prefs.edit().putString("master_key", it).apply()
        }
        val machineId = prefs.getString("machine_id", null) ?: hex(16).also {
            prefs.edit().putString("machine_id", it).apply()
        }

        val dataDir = File(filesDir, "gateway").apply { mkdirs() }
        val binary = File(dataDir, "deepaicode2api")
        assets.open("bin/deepaicode2api").use { input ->
            FileOutputStream(binary).use { output ->
                input.copyTo(output)
            }
        }
        binary.setReadable(true, false)
        binary.setExecutable(true, false)

        val env = LinkedHashMap(System.getenv())
        env["DEEPAI2API_HOST"] = host
        env["DEEPAI2API_PORT"] = port.toString()
        env["DEEPAI2API_DATA_PATH"] = File(dataDir, "state.json").absolutePath
        env["DEEPAI2API_ADMIN_PASSWORD"] = adminPassword
        env["DEEPAI2API_ALLOW_INSECURE"] = if (host == "0.0.0.0") "1" else "0"
        env["DEEPAI2API_MASTER_KEY"] = masterKey
        env["DEEPAI_MACHINE_ID"] = machineId
        env["HOME"] = dataDir.absolutePath

        val builder = ProcessBuilder(binary.absolutePath)
        builder.environment().clear()
        builder.environment().putAll(env)
        builder.redirectErrorStream(true)

        try {
            process = builder.start()
            logThread = Thread {
                process?.inputStream?.bufferedReader()?.useLines { lines ->
                    lines.forEach { android.util.Log.i("Gateway", it) }
                }
            }.also { it.start() }
        } catch (error: Exception) {
            android.util.Log.e("Gateway", "Could not start gateway", error)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    private fun stopGateway() {
        process?.destroy()
        try {
            process?.waitFor()
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
        process = null
        logThread?.interrupt()
        logThread = null
    }

    override fun onDestroy() {
        stopGateway()
        super.onDestroy()
    }

    private fun buildNotification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "DeepAICode2API Gateway",
                NotificationManager.IMPORTANCE_LOW,
            )
            manager.createNotificationChannel(channel)
        }

        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_gateway)
            .setContentTitle("DeepAICode2API läuft")
            .setContentText("Lokaler Gateway-Dienst aktiv")
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }
}
