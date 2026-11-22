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
        val main = MainActivity::class.java.name
        val launch = LaunchActivity::class.java.name
        val existing = getSystemService(ActivityManager::class.java)?.appTasks?.firstOrNull { t ->
            val info = runCatching { t.taskInfo }.getOrNull() ?: return@firstOrNull false
            val id = info.persistentId
            val base = info.baseActivity?.className
            val top = info.topActivity?.className
            // A task started from the home screen has the enabled icon alias at its base.
            val fromLauncher = base == launch || AppIcons.ALIASES.values.any { base == packageName + it }
            id != taskId && (base == main || top == main || fromLauncher)
        }
        if (existing != null) {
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
