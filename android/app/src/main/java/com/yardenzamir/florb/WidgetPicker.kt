package com.yardenzamir.florb

import android.app.Activity
import android.app.AlertDialog
import android.appwidget.AppWidgetProviderInfo
import android.content.Context
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.BaseAdapter
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import androidx.core.widget.doAfterTextChanged

/** Florb's own list of the widgets on the phone (README R44): preview, name, app and size in cells, with a search field. */
class WidgetPicker(
  private val activity: Activity,
  providers: List<AppWidgetProviderInfo>,
  private val appLabel: (packageName: String) -> String,
  /** The columns and rows that a widget takes at first. */
  private val sizeOf: (AppWidgetProviderInfo) -> Pair<Int, Int>,
  private val onPick: (AppWidgetProviderInfo) -> Unit,
) {
  private class Row(val info: AppWidgetProviderInfo, val label: String, val app: String)

  private val rows =
    providers.map { Row(it, it.loadLabel(activity.packageManager), appLabel(it.provider.packageName)) }.sortedWith(compareBy({ it.app.lowercase() }, { it.label.lowercase() }))

  /** Shows the list. The caller can dismiss it. */
  fun show(): AlertDialog {
    val themed = ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
    val adapter = Adapter()
    val list = ListView(themed).also { it.adapter = adapter }
    val search =
      EditText(themed).apply {
        hint = activity.getString(R.string.app_widgets_search)
        setSingleLine()
        doAfterTextChanged { adapter.filter(it.toString()) }
      }
    val content =
      LinearLayout(themed).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(4), dp(20), 0)
        addView(search, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(list, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
      }
    val dialog =
      AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
        .setTitle(R.string.app_widgets_pick_title)
        .setView(content)
        .setNegativeButton(android.R.string.cancel, null)
        .create()
    list.setOnItemClickListener { _, _, position, _ ->
      dialog.dismiss()
      onPick(adapter.getItem(position))
    }
    dialog.show()
    // A list of many widgets takes most of the screen; the dialog would wrap it.
    dialog.window?.setLayout(MATCH_PARENT, (activity.resources.displayMetrics.heightPixels * 0.8f).toInt())
    return dialog
  }

  /** The rows whose name or app holds the text of [filter]. */
  private inner class Adapter : BaseAdapter() {
    private var shown = rows

    fun filter(text: String) {
      val query = text.trim().lowercase()
      shown = rows.filter { query in it.label.lowercase() || query in it.app.lowercase() }
      notifyDataSetChanged()
    }

    override fun getCount() = shown.size

    override fun getItem(position: Int): AppWidgetProviderInfo = shown[position].info

    override fun getItemId(position: Int) = position.toLong()

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
      val view = convertView as? LinearLayout ?: newRow(parent.context)
      val row = shown[position]
      val dpi = activity.resources.displayMetrics.densityDpi
      (view.getChildAt(0) as ImageView).setImageDrawable(row.info.loadPreviewImage(activity, dpi) ?: row.info.loadIcon(activity, dpi))
      val texts = view.getChildAt(1) as LinearLayout
      val (columns, lines) = sizeOf(row.info)
      (texts.getChildAt(0) as TextView).text = row.label
      (texts.getChildAt(1) as TextView).text = activity.getString(R.string.app_widgets_pick_detail, row.app, columns, lines)
      return view
    }

    private fun newRow(context: Context) =
      LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(10), 0, dp(10))
        addView(ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_CENTER }, LinearLayout.LayoutParams(dp(72), dp(56)))
        val texts =
          LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), 0, 0, 0)
            addView(TextView(context).apply { textSize = 16f })
            addView(TextView(context).apply { textSize = 13f; alpha = 0.7f })
          }
        addView(texts, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
      }
  }
}
