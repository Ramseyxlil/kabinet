package com.stonfagames.kabinet

import android.app.Activity
import android.app.ActivityManager
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle

/**
 * The launcher entry. It never shows anything and never starts Flutter: it hands the intent to
 * MainActivity and finishes.
 *
 * Why it exists: the notification plugin opens the app with the launcher intent plus
 * FLAG_ACTIVITY_NEW_TASK and its own action. With the empty taskAffinity (kept to prevent task
 * hijacking), Android could not match that to Kabinet's existing task and started a second
 * MainActivity, which meant a second Flutter engine running at the same time as the first.
 *
 * Launcher icon taps match the existing task by its root intent and bring it forward unchanged,
 * so a photo picker or file chooser opened from Kabinet stays open. A notification tap is sent
 * into the existing task, to the one MainActivity, through onNewIntent; any picker above it
 * closes, but the snap step and the photos already taken live in the app and are kept.
 */
class LaunchActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val target = Intent(intent).apply {
            component = ComponentName(this@LaunchActivity, MainActivity::class.java)
            flags = 0
        }
        // Kabinet keeps one task. Any other live task of this app is that task, whatever started
        // it (launcher icon, an icon alias, a notification, a widget or adb): bring it forward
        // instead of starting a second MainActivity.
        val tasks = getSystemService(ActivityManager::class.java)?.appTasks.orEmpty()
        val existing = tasks.firstOrNull { t ->
            val info = runCatching { t.taskInfo }.getOrNull() ?: return@firstOrNull false
            @Suppress("DEPRECATION")
            val id = if (android.os.Build.VERSION.SDK_INT >= 29) info.taskId else info.persistentId
            // numActivities is not filled in for every task, so only the id decides.
            id != taskId
        }
        android.util.Log.i("KabinetLaunch", "tasks=${tasks.size} existing=${existing != null} action=${intent.action}")
        val fromLauncher = intent.action == Intent.ACTION_MAIN && intent.hasCategory(Intent.CATEGORY_LAUNCHER) && intent.data == null
        if (existing != null && fromLauncher) {
            // Home screen icon: bring the task back exactly as it was (an open picker stays open).
            existing.moveToFront()
            finishAndRemoveTask()
        } else if (existing != null) {
            // Notification, widget or link: hand it to the one MainActivity (onNewIntent).
            target.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            existing.moveToFront()
            existing.startActivity(this, target, null)
            finishAndRemoveTask()
        } else {
            startActivity(target)
            finish()
        }
        // No animation for the hand-over: the user only sees MainActivity.
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
