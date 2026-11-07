package com.yardenzamir.florb

import android.app.Activity
import android.app.AlertDialog
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.util.Log
import android.util.SizeF
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.RequiresApi
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.yardenzamir.florb.AppWidgetSlots.Slot

/**
 * The Android widgets of the launcher (README R44): one [AppWidgetHost] with a fixed id, the [AppWidgetPaneView]s,
 * adding (Android's picker, else Florb's list), binding, configuring, resizing and removing, and pin requests.
 *
 * Widget ids belong to this phone, so they stay here, in [PREFS] (pane id → [AppWidgetSlots.Local] list). The layout
 * keeps only the providers ([AppWidgetPane.providers]); [storeProviders] writes them after each change.
 *
 * The activity forwards its results ([onActivityResult]); one add runs at a time ([pending]).
 */
class AppWidgets(
  private val activity: Activity,
  /** Stores the providers of the pane in the layout, top to bottom. */
  private val storeProviders: (paneId: String, providers: List<String>) -> Unit,
) : DefaultLifecycleObserver, AppWidgetPaneView.Actions {

  private val manager = AppWidgetManager.getInstance(activity)
  private val host = Host(activity.applicationContext) { views.values.forEach { render(it) } }
  private val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private val views = mutableMapOf<String, AppWidgetPaneView>()
  private val hostViews = mutableMapOf<Int, FlorbWidgetHostView>()
  private val density = activity.resources.displayMetrics.density

  /** An add that waits for Android's picker, the bind dialog or the widget's setup screen. */
  private data class Pending(
    val paneId: String,
    val appWidgetId: Int,
    /** The place of a "Tap to add … again" that this add fills, else null: the end of the column. */
    val index: Int?,
  )

  private var pending: Pending? = null

  init {
    deleteUnknownIds()
  }

  val paneViews: Collection<AppWidgetPaneView>
    get() = views.values

  /** The view of [pane], made on the first call. */
  fun view(pane: AppWidgetPane): AppWidgetPaneView {
    val view = views.getOrPut(pane.id) { AppWidgetPaneView(activity, pane, this) }
    view.pane = pane
    render(view)
    return view
  }

  /**
   * Forgets the views of panes that are not in [paneIds]. With [deleteGone], the widgets of those panes leave this
   * phone too. Pass false for a layout that the launcher could not read, so a broken layout never deletes widgets.
   */
  fun retain(paneIds: Set<String>, deleteGone: Boolean) {
    views.keys.retainAll(paneIds)
    if (!deleteGone) return
    for (paneId in prefs.all.keys.filter { it !in paneIds }) {
      local(paneId).forEach { delete(it.appWidgetId) }
      prefs.edit().remove(paneId).apply()
    }
  }

  override fun onStart(owner: LifecycleOwner) {
    host.startListening()
  }

  override fun onStop(owner: LifecycleOwner) {
    host.stopListening()
  }

  // --- The column ---------------------------------------------------------------------------------------------

  private fun local(paneId: String): List<AppWidgetSlots.Local> {
    val json = prefs.getString(paneId, null) ?: return emptyList()
    return try {
      AppWidgetSlots.fromJson(json)
    } catch (error: IllegalArgumentException) {
      // Florb wrote this text, so this is a bug. Say so, and start the pane empty: its widget ids go at the next start.
      Log.e(TAG, "Pane $paneId", error)
      toast("The Android widgets of this pane could not be read")
      prefs.edit().remove(paneId).apply()
      emptyList()
    }
  }

  private fun slots(view: AppWidgetPaneView): List<Slot> = AppWidgetSlots.slots(view.pane.providers, local(view.pane.id))

  /** Stores [slots] for the pane: the widget ids here, the providers in the layout. */
  private fun commit(view: AppWidgetPaneView, slots: List<Slot>) {
    prefs.edit().putString(view.pane.id, AppWidgetSlots.toJson(AppWidgetSlots.localOf(slots))).apply()
    val providers = AppWidgetSlots.hintsOf(slots)
    if (providers != view.pane.providers) {
      view.pane = view.pane.copy(providers = providers)
      storeProviders(view.pane.id, providers)
    }
    render(view)
  }

  private fun render(view: AppWidgetPaneView) {
    val columnDp = view.columnWidthDp()
    val items =
      slots(view).map { slot ->
        val info = (slot as? Slot.Bound)?.let { manager.getAppWidgetInfo(it.widget.appWidgetId) }
        if (slot is Slot.Bound && info != null) {
          val hostView = hostView(slot.widget.appWidgetId, info)
          val widthDp = AppWidgetSlots.width(rules(info), columnDp)
          sendSize(hostView, widthDp, slot.widget.heightDp)
          AppWidgetPaneView.Item.Widget(hostView, view.dp(widthDp), view.dp(slot.widget.heightDp))
        } else {
          // No widget here: a new phone, or the app is gone.
          AppWidgetPaneView.Item.Placeholder(placeholderText(slot.provider), view.dp(slotHeight(slot)))
        }
      }
    view.show(items)
  }

  override fun sizeChanged(view: AppWidgetPaneView) = render(view)

  private fun hostView(appWidgetId: Int, info: AppWidgetProviderInfo): FlorbWidgetHostView =
    hostViews.getOrPut(appWidgetId) {
      // Not the activity: its AppCompat inflater turns an ImageView into an AppCompatImageView, which RemoteViews
      // refuses ("can't use method with RemoteViews"), so the widget shows "Can't load widget".
      val created = host.createView(activity.applicationContext, appWidgetId, info)
      check(created is FlorbWidgetHostView) { "The widget host made a ${created.javaClass.simpleName}" }
      created.onLongPress = { widgetMenu(appWidgetId, it) }
      created
    }

  /** Tells the widget its size, only when it changed. */
  private fun sendSize(view: FlorbWidgetHostView, widthDp: Int, heightDp: Int) {
    val size = widthDp to heightDp
    if (view.sentSize == size) return
    view.sentSize = size
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      view.updateAppWidgetSize(Bundle(), listOf(SizeF(widthDp.toFloat(), heightDp.toFloat())))
    } else {
      @Suppress("DEPRECATION")
      view.updateAppWidgetSize(null, widthDp, heightDp, widthDp, heightDp)
    }
  }

  private fun placeholderText(provider: String): String {
    val info = providerInfo(provider)
    return if (info != null) activity.getString(R.string.app_widgets_restore, info.loadLabel(activity.packageManager))
    else activity.getString(R.string.app_widgets_not_installed, provider.substringBefore('/'))
  }

  /**
   * The height of a place, in dp. A "Tap to add … again" place takes the default height of its widget, so the column does
   * not move when the widget fills it. A provider that is not installed gets [PLACEHOLDER_DP].
   */
  private fun slotHeight(slot: Slot): Int =
    when (slot) {
      is Slot.Bound -> slot.widget.heightDp
      is Slot.Missing -> providerInfo(slot.provider)?.let { AppWidgetSlots.defaultHeight(rules(it)) } ?: PLACEHOLDER_DP
    }

  /** The free height for one more widget, or for the place [except] when it changes, in dp. */
  private fun freeHeight(view: AppWidgetPaneView, slots: List<Slot>, except: Int?): Int {
    val heights = slots.filterIndexed { index, _ -> index != except }.map(::slotHeight)
    return AppWidgetSlots.freeHeight(heights, view.columnHeightDp())
  }

  private fun rules(info: AppWidgetProviderInfo): AppWidgetSlots.Rules {
    fun dp(px: Int) = (px / density).toInt()
    val modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    return AppWidgetSlots.Rules(
      minHeightDp = dp(info.minHeight),
      targetCells = if (modern) info.targetCellHeight else 0,
      minResizeHeightDp = dp(info.minResizeHeight),
      maxResizeHeightDp = if (modern) dp(info.maxResizeHeight) else 0,
      resizesVertically = info.resizeMode and AppWidgetProviderInfo.RESIZE_VERTICAL != 0,
      maxResizeWidthDp = if (modern) dp(info.maxResizeWidth) else 0,
    )
  }

  private fun providerInfo(provider: String): AppWidgetProviderInfo? {
    val component = ComponentName.unflattenFromString(provider) ?: return null
    return manager.installedProviders.firstOrNull { it.provider == component }
  }

  // --- Adding -------------------------------------------------------------------------------------------------

  /** A long press on an empty part: Android's widget picker (it also binds), else Florb's list of widgets. */
  override fun add(view: AppWidgetPaneView) {
    if (pending != null) return
    if (slots(view).size >= AppWidgetSlots.LIMIT) {
      toast(activity.getString(R.string.app_widgets_full, AppWidgetSlots.LIMIT))
      return
    }
    val id = host.allocateAppWidgetId()
    pending = Pending(view.pane.id, id, null)
    val pick = Intent(AppWidgetManager.ACTION_APPWIDGET_PICK).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
    if (pick.resolveActivity(activity.packageManager) != null) {
      try {
        activity.startActivityForResult(pick, REQUEST_PICK)
        return
      } catch (_: ActivityNotFoundException) {
        // Florb's list below.
      } catch (_: SecurityException) {
        // The picker is not open to other apps: Florb's list below.
      }
    }
    showProviderList()
  }

  /** A tap on "Tap to add … again": the same provider in the same place. */
  override fun restore(view: AppWidgetPaneView, index: Int) {
    if (pending != null) return
    val slot = slots(view).getOrNull(index) ?: return
    val info = providerInfo(slot.provider)
    if (info == null) {
      toast(placeholderText(slot.provider))
      return
    }
    pending = Pending(view.pane.id, host.allocateAppWidgetId(), index)
    bind(info)
  }

  /** Florb's own list of the widgets on the phone: name, app, preview. */
  private fun showProviderList() {
    val providers =
      manager.installedProviders.sortedWith(compareBy({ appLabel(it.provider.packageName).lowercase() }, { it.loadLabel(activity.packageManager).lowercase() }))
    if (providers.isEmpty()) {
      toast(activity.getString(R.string.app_widgets_none))
      cancel()
      return
    }
    var chosen = false
    AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
      .setTitle(R.string.app_widgets_pick_title)
      .setAdapter(ProviderAdapter(providers)) { _, which ->
        chosen = true
        bind(providers[which])
      }
      .setOnDismissListener { if (!chosen) cancel() }
      .show()
  }

  /** Binds the pending id to [info]: at once when Android allows it, else after Android's dialog. */
  private fun bind(info: AppWidgetProviderInfo) {
    val add = pending ?: return
    if (!fits(add, info)) return
    val options = plannedOptions(add, info)
    if (manager.bindAppWidgetIdIfAllowed(add.appWidgetId, Process.myUserHandle(), info.provider, options)) {
      configureOrAdd(info)
      return
    }
    val intent =
      Intent(AppWidgetManager.ACTION_APPWIDGET_BIND)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, add.appWidgetId)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_PROVIDER, info.provider)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_OPTIONS, options)
    try {
      activity.startActivityForResult(intent, REQUEST_BIND)
    } catch (_: ActivityNotFoundException) {
      cancel()
    }
  }

  /** Runs the widget's setup screen when it needs one, else adds it. */
  private fun configureOrAdd(info: AppWidgetProviderInfo) {
    val add = pending ?: return
    if (!fits(add, info)) return
    // Android's picker binds without a size; the widget gets one before its setup screen and its first update.
    manager.updateAppWidgetOptions(add.appWidgetId, plannedOptions(add, info))
    if (needsSetup(info)) {
      try {
        startSetup(add.appWidgetId, info, REQUEST_CONFIGURE)
        return
      } catch (_: SecurityException) {
        // The setup screen is not open to Florb: add the widget without it.
      } catch (_: ActivityNotFoundException) {
        // No setup screen after all: add the widget without it.
      }
    }
    finishAdd(info)
  }

  private fun needsSetup(info: AppWidgetProviderInfo): Boolean {
    if (info.configure == null) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
    val optional = AppWidgetProviderInfo.WIDGET_FEATURE_CONFIGURATION_OPTIONAL or AppWidgetProviderInfo.WIDGET_FEATURE_RECONFIGURABLE
    return info.widgetFeatures and optional != optional
  }

  private fun canReconfigure(info: AppWidgetProviderInfo): Boolean =
    info.configure != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.widgetFeatures and AppWidgetProviderInfo.WIDGET_FEATURE_RECONFIGURABLE != 0

  private fun startSetup(appWidgetId: Int, info: AppWidgetProviderInfo, requestCode: Int) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      host.startAppWidgetConfigureActivityForResult(activity, appWidgetId, 0, requestCode, null)
    } else {
      val intent = Intent(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE).setComponent(info.configure).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
      activity.startActivityForResult(intent, requestCode)
    }
  }

  /** True when the widget fits in its place, else says so and ends the add. */
  private fun fits(add: Pending, info: AppWidgetProviderInfo): Boolean {
    val view = views[add.paneId] ?: return false.also { cancel() }
    val free = freeHeight(view, slots(view), add.index.takeIf { isTarget(view, add, info) })
    if (AppWidgetSlots.placeHeight(rules(info), free) != null) return true
    toast(activity.getString(R.string.app_widgets_no_room, info.loadLabel(activity.packageManager), AppWidgetSlots.heights(rules(info)).first, maxOf(free, 0)))
    cancel()
    return false
  }

  /**
   * The size that the widget gets in its place, as widget options. A widget must know its size from the bind on: a
   * Glance widget with no size fails its first update and shows "Can't show content".
   */
  private fun plannedOptions(add: Pending, info: AppWidgetProviderInfo): Bundle {
    val view = checkNotNull(views[add.paneId]) { "The pane of an add is gone" }
    val rules = rules(info)
    val height = AppWidgetSlots.placeHeight(rules, freeHeight(view, slots(view), add.index.takeIf { isTarget(view, add, info) })) ?: AppWidgetSlots.defaultHeight(rules)
    return sizeOptions(AppWidgetSlots.width(rules, view.columnWidthDp()), height)
  }

  private fun sizeOptions(width: Int, height: Int): Bundle =
    Bundle().apply {
      putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, width)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, height)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        putParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, arrayListOf(SizeF(width.toFloat(), height.toFloat())))
      }
    }

  /** True when the place of [add] still waits for this provider (a layout from elsewhere can change the column). */
  private fun isTarget(view: AppWidgetPaneView, add: Pending, info: AppWidgetProviderInfo): Boolean {
    val slot = add.index?.let { slots(view).getOrNull(it) } ?: return false
    return slot.provider == info.provider.flattenToString()
  }

  private fun finishAdd(info: AppWidgetProviderInfo) {
    val add = pending ?: return
    pending = null
    val view = views[add.paneId]
    if (view == null) {
      delete(add.appWidgetId)
      return
    }
    val slots = slots(view)
    val index = add.index.takeIf { isTarget(view, add, info) }
    val height = AppWidgetSlots.placeHeight(rules(info), freeHeight(view, slots, index))
    if (height == null) {
      delete(add.appWidgetId)
      return
    }
    val bound = Slot.Bound(AppWidgetSlots.Local(add.appWidgetId, info.provider.flattenToString(), height))
    if (index == null) {
      commit(view, slots + bound)
    } else {
      (slots[index] as? Slot.Bound)?.let { delete(it.widget.appWidgetId) }
      commit(view, slots.toMutableList().also { it[index] = bound })
    }
  }

  /** Ends the pending add without a widget. */
  private fun cancel() {
    pending?.let { delete(it.appWidgetId) }
    pending = null
  }

  /** The result of the picker, the bind dialog or a setup screen. False for a request that is not about widgets. */
  fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
    if (requestCode == REQUEST_RECONFIGURE) return true
    if (requestCode != REQUEST_PICK && requestCode != REQUEST_BIND && requestCode != REQUEST_CONFIGURE) return false
    val add = pending
    val id = data?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1)?.takeIf { it != -1 } ?: add?.appWidgetId
    if (add == null || id != add.appWidgetId) {
      // An add that this launcher no longer knows (the activity started again in between): drop its widget.
      id?.let(::delete)
      cancel()
      return true
    }
    val info = manager.getAppWidgetInfo(id)
    if (resultCode != Activity.RESULT_OK || info == null) {
      cancel()
      return true
    }
    if (requestCode == REQUEST_CONFIGURE) finishAdd(info) else configureOrAdd(info)
    return true
  }

  // --- Menus --------------------------------------------------------------------------------------------------

  private fun widgetMenu(appWidgetId: Int, anchor: View) {
    val view = views.values.firstOrNull { pane -> slots(pane).any { it is Slot.Bound && it.widget.appWidgetId == appWidgetId } } ?: return
    val slots = slots(view)
    val index = slots.indexOfFirst { it is Slot.Bound && it.widget.appWidgetId == appWidgetId }
    val widget = (slots[index] as Slot.Bound).widget
    val info = manager.getAppWidgetInfo(appWidgetId) ?: return
    val free = freeHeight(view, slots, index) - widget.heightDp
    val taller = AppWidgetSlots.resized(rules(info), widget.heightDp, 1, free)
    val shorter = AppWidgetSlots.resized(rules(info), widget.heightDp, -1, free)
    val menu = PopupMenu(ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault), anchor, Gravity.CENTER)
    if (taller != null) menu.menu.add(R.string.app_widgets_taller).setOnMenuItemClickListener { resize(view, appWidgetId, taller) }
    if (shorter != null) menu.menu.add(R.string.app_widgets_shorter).setOnMenuItemClickListener { resize(view, appWidgetId, shorter) }
    if (canReconfigure(info)) {
      menu.menu.add(R.string.app_widgets_reconfigure).setOnMenuItemClickListener {
        try {
          startSetup(appWidgetId, info, REQUEST_RECONFIGURE)
        } catch (_: RuntimeException) {
          toast(activity.getString(R.string.pane_no_handler, info.loadLabel(activity.packageManager)))
        }
        true
      }
    }
    menu.menu.add(R.string.app_widgets_remove).setOnMenuItemClickListener { remove(view, appWidgetId) }
    menu.show()
  }

  override fun placeholderMenu(view: AppWidgetPaneView, index: Int, anchor: View) {
    val menu = PopupMenu(ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault), anchor, Gravity.CENTER)
    menu.menu.add(R.string.app_widgets_remove).setOnMenuItemClickListener {
      val slots = slots(view)
      if (index in slots.indices) {
        (slots[index] as? Slot.Bound)?.let { delete(it.widget.appWidgetId) }
        commit(view, slots.filterIndexed { place, _ -> place != index })
      }
      true
    }
    menu.show()
  }

  private fun resize(view: AppWidgetPaneView, appWidgetId: Int, heightDp: Int): Boolean {
    commit(view, slots(view).map { if (it is Slot.Bound && it.widget.appWidgetId == appWidgetId) Slot.Bound(it.widget.copy(heightDp = heightDp)) else it })
    return true
  }

  private fun remove(view: AppWidgetPaneView, appWidgetId: Int): Boolean {
    delete(appWidgetId)
    commit(view, slots(view).filterNot { it is Slot.Bound && it.widget.appWidgetId == appWidgetId })
    return true
  }

  // --- Pin requests ---------------------------------------------------------------------------------------------

  /**
   * An app asked to add a widget (`requestPinAppWidget`, only while Florb is the default Home app). It goes to the end
   * of the first Android widget pane of [panes] when it fits there. Returns what to tell the person.
   */
  @RequiresApi(Build.VERSION_CODES.O)
  fun acceptPin(request: LauncherApps.PinItemRequest, panes: List<AppWidgetPane>): String {
    val info = request.getAppWidgetProviderInfo(activity) ?: return activity.getString(R.string.app_widgets_none)
    val pane = panes.firstOrNull() ?: return activity.getString(R.string.app_widgets_pin_no_pane)
    val view = views[pane.id] ?: return activity.getString(R.string.app_widgets_pin_not_running)
    val slots = slots(view)
    if (slots.size >= AppWidgetSlots.LIMIT) return activity.getString(R.string.app_widgets_full, AppWidgetSlots.LIMIT)
    val label = info.loadLabel(activity.packageManager)
    val free = freeHeight(view, slots, null)
    val height = AppWidgetSlots.placeHeight(rules(info), free) ?: return activity.getString(R.string.app_widgets_no_room, label, AppWidgetSlots.heights(rules(info)).first, maxOf(free, 0))
    val id = host.allocateAppWidgetId()
    if (!request.accept(Bundle().apply { putInt(AppWidgetManager.EXTRA_APPWIDGET_ID, id) })) {
      delete(id)
      return activity.getString(R.string.app_widgets_none)
    }
    manager.updateAppWidgetOptions(id, sizeOptions(AppWidgetSlots.width(rules(info), view.columnWidthDp()), height))
    commit(view, slots + Slot.Bound(AppWidgetSlots.Local(id, info.provider.flattenToString(), height)))
    return activity.getString(R.string.app_widgets_pin_added, label, pane.label)
  }

  // --- Helpers ----------------------------------------------------------------------------------------------------

  private fun delete(appWidgetId: Int) {
    host.deleteAppWidgetId(appWidgetId)
    hostViews.remove(appWidgetId)
  }

  /** Ids that the host holds but no pane names: left over from an add that the launcher did not see end. */
  private fun deleteUnknownIds() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val known = prefs.all.keys.flatMap { local(it) }.map { it.appWidgetId }.toSet()
    host.appWidgetIds.filter { it !in known }.forEach { host.deleteAppWidgetId(it) }
  }

  private fun appLabel(packageName: String): String =
    try {
      activity.packageManager.getApplicationLabel(activity.packageManager.getApplicationInfo(packageName, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
      packageName
    }

  private fun toast(text: String) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()

  private inner class ProviderAdapter(private val providers: List<AppWidgetProviderInfo>) : BaseAdapter() {
    override fun getCount() = providers.size

    override fun getItem(position: Int) = providers[position]

    override fun getItemId(position: Int) = position.toLong()

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
      val row = convertView as? LinearLayout ?: newRow(parent.context)
      val info = providers[position]
      val dpi = activity.resources.displayMetrics.densityDpi
      (row.getChildAt(0) as ImageView).setImageDrawable(info.loadPreviewImage(activity, dpi) ?: info.loadIcon(activity, dpi))
      val texts = row.getChildAt(1) as LinearLayout
      (texts.getChildAt(0) as TextView).text = info.loadLabel(activity.packageManager)
      (texts.getChildAt(1) as TextView).text = appLabel(info.provider.packageName)
      return row
    }

    private fun newRow(context: Context): LinearLayout {
      fun dp(value: Int) = (value * density).toInt()
      return LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(20), dp(10), dp(20), dp(10))
        addView(ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_CENTER }, LinearLayout.LayoutParams(dp(72), dp(56)))
        addView(
          LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), 0, 0, 0)
            addView(TextView(context).apply { textSize = 16f })
            addView(TextView(context).apply { textSize = 13f; alpha = 0.7f })
          },
          LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
      }
    }
  }

  private class Host(context: Context, private val onProvidersChange: () -> Unit) : AppWidgetHost(context, HOST_ID) {
    override fun onCreateView(context: Context, appWidgetId: Int, appWidget: AppWidgetProviderInfo?): AppWidgetHostView = FlorbWidgetHostView(context)

    override fun onProvidersChanged() = onProvidersChange()
  }

  companion object {
    private const val TAG = "FlorbAppWidgets"
    private const val PREFS = "florb-app-widgets"
    /** The one widget host of Florb. Never change it: Android keeps the widgets of a host by this id. */
    private const val HOST_ID = 0x464c
    /** Height of a "Tap to add … again" place of a provider that is not installed, in dp. */
    private const val PLACEHOLDER_DP = 56
    private const val REQUEST_PICK = 0x4a1
    private const val REQUEST_BIND = 0x4a2
    private const val REQUEST_CONFIGURE = 0x4a3
    private const val REQUEST_RECONFIGURE = 0x4a4
  }
}
