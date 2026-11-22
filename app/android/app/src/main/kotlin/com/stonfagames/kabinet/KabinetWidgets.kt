package com.stonfagames.kabinet

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import es.antonborri.home_widget.HomeWidgetBackgroundIntent
import es.antonborri.home_widget.HomeWidgetProvider
import org.json.JSONArray

/**
 * Today's doses on the home screen. Rows are written by the app (WidgetSync); Taken runs a Dart
 * callback in the background that saves the dose without opening the app. Tapping the widget
 * opens the app. Colours follow the light or dark setting of the phone.
 */
abstract class KabinetWidgetBase(private val rows: Int) : HomeWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray, widgetData: SharedPreferences) {
        for (id in appWidgetIds) appWidgetManager.updateAppWidget(id, build(context, widgetData))
    }

    private fun build(context: Context, data: SharedPreferences): RemoteViews {
        val views = RemoteViews(context.packageName, if (rows == 1) R.layout.widget_small else R.layout.widget_medium)
        views.setTextViewText(R.id.widget_title, data.getString("title", "Today"))
        val open = Intent(context, LaunchActivity::class.java).apply { flags = Intent.FLAG_ACTIVITY_NEW_TASK }
        views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        val all = runCatching { JSONArray(data.getString("doses", "[]")) }.getOrDefault(JSONArray())
        // Doses still to take first, then the ones already taken.
        val list = (0 until all.length()).map { all.getJSONObject(it) }.sortedBy { if (it.optBoolean("taken")) 1 else 0 }
        val rowIds = listOf(R.id.row0, R.id.row1, R.id.row2, R.id.row3)
        val nameIds = listOf(R.id.name0, R.id.name1, R.id.name2, R.id.name3)
        val timeIds = listOf(R.id.time0, R.id.time1, R.id.time2, R.id.time3)
        val btnIds = listOf(R.id.taken0, R.id.taken1, R.id.taken2, R.id.taken3)
        views.setViewVisibility(R.id.widget_empty, if (list.isEmpty()) View.VISIBLE else View.GONE)
        views.setTextViewText(R.id.widget_empty, data.getString("empty", "No doses today"))
        for (i in 0 until rows) {
            if (i >= list.size) {
                views.setViewVisibility(rowIds[i], View.GONE)
                continue
            }
            val d = list[i]
            views.setViewVisibility(rowIds[i], View.VISIBLE)
            views.setTextViewText(nameIds[i], d.optString("name"))
            views.setTextViewText(timeIds[i], d.optString("time"))
            val taken = d.optBoolean("taken")
            views.setTextViewText(btnIds[i], if (taken) "✓" else data.getString("takenLabel", "Taken"))
            views.setBoolean(btnIds[i], "setEnabled", !taken)
            val uri = Uri.parse("kabinet://taken?pack=${Uri.encode(d.optString("packId"))}&time=${Uri.encode(d.optString("time"))}")
            views.setOnClickPendingIntent(btnIds[i], HomeWidgetBackgroundIntent.getBroadcast(context, uri))
        }
        return views
    }
}

class KabinetWidgetSmall : KabinetWidgetBase(1)
class KabinetWidgetMedium : KabinetWidgetBase(4)
