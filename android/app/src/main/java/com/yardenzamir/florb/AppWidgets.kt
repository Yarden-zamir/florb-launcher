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
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.text.Editable
import android.text.TextWatcher
import android.util.Log
import android.util.SizeF
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.RequiresApi
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.yardenzamir.florb.AppWidgetGrid.Limits
import com.yardenzamir.florb.AppWidgetSlots.Card
import com.yardenzamir.florb.AppWidgetSlots.Local
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Android widgets of the launcher (README R44, R59): one [AppWidgetHost] with a fixed id, the [AppWidgetPaneView]s,
 * adding (Florb's list with search), binding, configuring, moving, resizing, stacks, padding and removing, and pin
 * requests.
 *
 * Widget ids belong to this phone, so they stay here, in [PREFS] (pane id → [Local] list, each with its box id). The
 * layout keeps the grid with provider names ([AppWidgetPane.grid]); [storeGrid] writes it after each change.
 *
 * The activity forwards its results ([onActivityResult]); one add runs at a time ([pending]). A new add replaces an add
 * whose bind dialog or setup screen never sent its result ([startAdd]).
 */
class AppWidgets(
  private val activity: Activity,
  /** Stores the grid of the pane in the layout. */
  private val storeGrid: (paneId: String, grid: AppWidgetGrid) -> Unit,
  /** A pane starts a screen of its own now (bind, setup); null: that start failed. A mini pane stays open over it. */
  private val screenOf: (paneId: String?) -> Unit,
) : DefaultLifecycleObserver, AppWidgetPaneView.Actions {

  private val manager = AppWidgetManager.getInstance(activity)
  private val host = Host(activity.applicationContext) { views.values.forEach { render(it) } }
  private val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private val views = mutableMapOf<String, AppWidgetPaneView>()
  private val hostViews = mutableMapOf<Int, FlorbWidgetHostView>()
  private val density = activity.resources.displayMetrics.density
  /** The size in dp of each pane's grid at its home, for [report]. Written on the UI thread, read off it. */
  private val homeSizes = ConcurrentHashMap<String, Pair<Int, Int>>()

  /** Where a widget that the person adds goes. */
  private sealed interface Target {
    /** A new box with its top left near this cell. */
    data class NewBox(val col: Int, val row: Int) : Target

    /** One more card at the end of the stack of a box. */
    data class Stack(val boxId: String) : Target

    /** A card of a box that has no widget on this phone ("Tap to add … again"). */
    data class Card(val boxId: String, val index: Int) : Target
  }

  /** An add that waits for the bind dialog or the widget's setup screen. */
  private data class Pending(val paneId: String, val appWidgetId: Int, val target: Target)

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
    homeSizes.keys.retainAll(paneIds)
    if (!deleteGone) return
    for (paneId in prefs.all.keys.filter { it !in paneIds }) {
      local(paneId).forEach { delete(it.appWidgetId) }
      prefs.edit().remove(paneId).apply()
    }
  }

  // Like Launcher3: the system service can throw here (a widget with a large update), and Home must stay (README R79).
  override fun onStart(owner: LifecycleOwner) = Guard.run("widget host start") { host.startListening() }

  override fun onStop(owner: LifecycleOwner) = Guard.run("widget host stop") { host.stopListening() }

  // --- The grid -------------------------------------------------------------------------------------------------

  private fun local(paneId: String): List<Local> {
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

  /**
   * The boxes of the pane with the widgets of this phone. A widget that no card names any more (the layout editor
   * removed its box) leaves the phone here.
   *
   * Limit: a layout from the sync server that an older edit wrote can miss a widget that the person added at the same
   * time on the phone, and that widget goes too. Revisit if that happens in use: keep such widgets for a while.
   */
  private fun match(view: AppWidgetPaneView): AppWidgetSlots.Match {
    val stored = local(view.pane.id)
    val match = AppWidgetSlots.match(view.pane.grid, stored)
    if (match.orphans.isNotEmpty() || match.local != stored) {
      match.orphans.forEach { delete(it.appWidgetId) }
      prefs.edit().putString(view.pane.id, AppWidgetSlots.toJson(match.local)).apply()
    }
    return match
  }

  /** Stores [grid] in the layout and [local] here. */
  private fun commit(view: AppWidgetPaneView, grid: AppWidgetGrid, local: List<Local>) {
    prefs.edit().putString(view.pane.id, AppWidgetSlots.toJson(local)).apply()
    if (grid != view.pane.grid) {
      view.pane = view.pane.copy(grid = grid)
      storeGrid(view.pane.id, grid)
    }
    render(view)
  }

  private fun commit(view: AppWidgetPaneView, grid: AppWidgetGrid) = commit(view, grid, local(view.pane.id))

  private fun render(view: AppWidgetPaneView) {
    val grid = view.pane.grid
    val metrics = view.metrics
    val boxes =
      match(view).placed.map { placed ->
        val box = metrics.box(placed.box.span)
        val cards =
          placed.cards.map { card ->
            val info = (card as? Card.Bound)?.let { manager.getAppWidgetInfo(it.widget.appWidgetId) }
            if (card is Card.Bound && info != null) {
              val hostView = hostView(card.widget.appWidgetId, info)
              hostView.padded = grid.paddingOf(placed.box)
              hostView.cornerRadius = grid.radiusOf(placed.box) * density
              sendSize(hostView, box)
              AppWidgetPaneView.CardContent.Widget(hostView)
            } else {
              // No widget here: a new phone, or the app is gone.
              AppWidgetPaneView.CardContent.Placeholder(placeholderText(card.provider))
            }
          }
        AppWidgetPaneView.BoxContent(placed.box.id, placed.box.span, cards, grid.radiusOf(placed.box) * density)
      }
    view.show(boxes)
  }

  override fun sizeChanged(view: AppWidgetPaneView) = render(view)

  override fun measuredAtHome(view: AppWidgetPaneView, widthPx: Int, heightPx: Int) {
    val size = toDp(widthPx) to toDp(heightPx)
    if (size.first > 0 && size.second > 0) homeSizes[view.pane.id] = size
  }

  /**
   * The widget report of the phone (README R73, `WidgetsReport` of src/remote/protocol.ts): every installed provider
   * with its label, its app and its size rules, and the grid size of each pane at its home. No widget ids and nothing
   * that a widget shows. Safe to call off the UI thread.
   */
  fun report(): JSONObject {
    val providers = JSONArray()
    for (info in manager.installedProviders) {
      val name = info.provider.flattenToString()
      // A name that the layout cannot hold cannot go in a box either.
      if (!AppWidgetGrid.isProviderName(name)) continue
      val rules = rules(info)
      val (padW, padH) = padDp(info, padded = true)
      val resize =
        when {
          rules.resizesHorizontally && rules.resizesVertically -> "both"
          rules.resizesHorizontally -> "horizontal"
          rules.resizesVertically -> "vertical"
          else -> "none"
        }
      providers.put(
        JSONObject()
          .put("provider", name)
          .put("label", info.loadLabel(activity.packageManager).take(REPORT_TEXT_LIMIT))
          .put("app", appLabel(info.provider.packageName).take(REPORT_TEXT_LIMIT))
          .put("minWidth", rules.minWidthDp.coerceAtLeast(0))
          .put("minHeight", rules.minHeightDp.coerceAtLeast(0))
          .put("minResizeWidth", rules.minResizeWidthDp.coerceAtLeast(0))
          .put("minResizeHeight", rules.minResizeHeightDp.coerceAtLeast(0))
          .put("maxResizeWidth", rules.maxResizeWidthDp.coerceAtLeast(0))
          .put("maxResizeHeight", rules.maxResizeHeightDp.coerceAtLeast(0))
          .put("targetCellWidth", rules.targetCellWidth.coerceAtLeast(0))
          .put("targetCellHeight", rules.targetCellHeight.coerceAtLeast(0))
          .put("resize", resize)
          .put("paddingWidth", padW.coerceAtLeast(0))
          .put("paddingHeight", padH.coerceAtLeast(0))
      )
    }
    val panes = JSONObject()
    for ((id, size) in homeSizes) panes.put(id, JSONObject().put("width", size.first).put("height", size.second))
    return JSONObject().put("providers", providers).put("panes", panes)
  }

  private fun hostView(appWidgetId: Int, info: AppWidgetProviderInfo): FlorbWidgetHostView =
    hostViews.getOrPut(appWidgetId) {
      // Not the activity: its AppCompat inflater turns an ImageView into an AppCompatImageView, which RemoteViews
      // refuses ("can't use method with RemoteViews"), so the widget shows "Can't load widget".
      val created = host.createView(activity.applicationContext, appWidgetId, info)
      check(created is FlorbWidgetHostView) { "The widget host made a ${created.javaClass.simpleName}" }
      created
    }

  /** Tells the widget the size of its box less its padding, only when it changed. */
  private fun sendSize(view: FlorbWidgetHostView, box: AppWidgetGrid.Box) {
    val padding = view.currentPadding
    val widthDp = toDp(box.width - padding.left - padding.right)
    val heightDp = toDp(box.height - padding.top - padding.bottom)
    val size = widthDp to heightDp
    if (view.sentSize == size || widthDp <= 0 || heightDp <= 0) return
    view.sentSize = size
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      // One size: the box has this size in every orientation until the pane measures again, and then it gets a new one.
      view.updateAppWidgetSize(Bundle(), listOf(SizeF(widthDp.toFloat(), heightDp.toFloat())))
    } else {
      @Suppress("DEPRECATION")
      view.updateAppWidgetSize(null, widthDp, heightDp, widthDp, heightDp)
    }
  }

  override fun resizing(view: AppWidgetPaneView, boxId: String, span: Span) {
    val box = view.metrics.box(span)
    match(view).placed.firstOrNull { it.box.id == boxId }?.cards?.forEach { card ->
      if (card is Card.Bound) hostViews[card.widget.appWidgetId]?.let { sendSize(it, box) }
    }
  }

  override fun place(view: AppWidgetPaneView, boxId: String, span: Span): Boolean {
    val grid = view.pane.grid
    val box = grid.box(boxId) ?: return false
    if (!grid.fits(span, boxId)) return false
    commit(view, grid.with(box.copy(span = span)))
    return true
  }

  private fun placeholderText(provider: String): String {
    val info = providerInfo(provider)
    return if (info != null) activity.getString(R.string.app_widgets_restore, info.loadLabel(activity.packageManager))
    else activity.getString(R.string.app_widgets_not_installed, provider.substringBefore('/'))
  }

  private fun toDp(px: Int): Int = (px / density).toInt()

  private fun rules(info: AppWidgetProviderInfo): AppWidgetGrid.Rules {
    fun dp(px: Int) = (px / density).toInt()
    val modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    return AppWidgetGrid.Rules(
      minWidthDp = dp(info.minWidth),
      minHeightDp = dp(info.minHeight),
      minResizeWidthDp = dp(info.minResizeWidth),
      minResizeHeightDp = dp(info.minResizeHeight),
      maxResizeWidthDp = if (modern) dp(info.maxResizeWidth) else 0,
      maxResizeHeightDp = if (modern) dp(info.maxResizeHeight) else 0,
      targetCellWidth = if (modern) info.targetCellWidth else 0,
      targetCellHeight = if (modern) info.targetCellHeight else 0,
      resizesHorizontally = info.resizeMode and AppWidgetProviderInfo.RESIZE_HORIZONTAL != 0,
      resizesVertically = info.resizeMode and AppWidgetProviderInfo.RESIZE_VERTICAL != 0,
    )
  }

  /** Android's default padding of the widget, in dp per axis, or 0 when the box drops it. */
  private fun padDp(info: AppWidgetProviderInfo, padded: Boolean): Pair<Int, Int> {
    if (!padded) return 0 to 0
    val padding: Rect = AppWidgetHostView.getDefaultPaddingForWidget(activity, info.provider, null)
    return toDp(padding.left + padding.right) to toDp(padding.top + padding.bottom)
  }

  private fun dpMetrics(view: AppWidgetPaneView) = view.metrics.scaled(1 / density)

  /** The span of a new widget of [info] in [view], with the pane's padding. */
  private fun defaultSpan(view: AppWidgetPaneView, info: AppWidgetProviderInfo): Pair<Pair<Int, Int>, Limits> {
    val grid = view.pane.grid
    val (padW, padH) = padDp(info, grid.padding)
    val rules = rules(info)
    val span = AppWidgetGrid.defaultSpan(rules, dpMetrics(view), grid, padW, padH)
    return span to AppWidgetGrid.limits(rules, dpMetrics(view), grid, span.first, span.second, padW, padH)
  }

  /**
   * The spans of a box: the limits that every installed widget of its stack allows. A widget that does not resize on an
   * axis keeps that axis. Only "not installed" places: any size.
   */
  override fun limits(view: AppWidgetPaneView, boxId: String): Limits? {
    val grid = view.pane.grid
    val box = grid.box(boxId) ?: return null
    val all =
      box.widgets.mapNotNull(::providerInfo).map { info ->
        val (padW, padH) = padDp(info, grid.paddingOf(box))
        AppWidgetGrid.limits(rules(info), dpMetrics(view), grid, box.span.w, box.span.h, padW, padH)
      }
    if (all.isEmpty()) return Limits(1, grid.columns, 1, grid.rows)
    fun range(low: Int, high: Int, current: Int) = if (low <= high) low to high else current to current
    val (minW, maxW) = range(all.maxOf { it.minW }, all.minOf { it.maxW }, box.span.w)
    val (minH, maxH) = range(all.maxOf { it.minH }, all.minOf { it.maxH }, box.span.h)
    // The current size always stays allowed, also when the layout editor set a size outside the widget's limits.
    return Limits(minOf(minW, box.span.w), maxOf(maxW, box.span.w), minOf(minH, box.span.h), maxOf(maxH, box.span.h)).takeIf { it.resizes }
  }

  private fun providerInfo(provider: String): AppWidgetProviderInfo? {
    val component = ComponentName.unflattenFromString(provider) ?: return null
    return manager.installedProviders.firstOrNull { it.provider == component }
  }

  // --- Adding -------------------------------------------------------------------------------------------------

  /** A long press on an empty cell: Florb's list of widgets, and the widget goes there. */
  override fun addAt(view: AppWidgetPaneView, col: Int, row: Int) {
    if (view.pane.grid.boxes.size >= AppWidgetGrid.ITEMS_LIMIT) {
      toast(activity.getString(R.string.app_widgets_full, AppWidgetGrid.ITEMS_LIMIT))
      return
    }
    showProviderList(view, Target.NewBox(col, row))
  }

  /** A tap on "Tap to add … again": the same provider on the same card. */
  override fun restore(view: AppWidgetPaneView, boxId: String, card: Int) {
    val provider = view.pane.grid.box(boxId)?.widgets?.getOrNull(card) ?: return
    val info = providerInfo(provider)
    if (info == null) {
      toast(placeholderText(provider))
      return
    }
    startAdd(view, Target.Card(boxId, card), info)
  }

  /**
   * Starts an add of [info] to [target]. The person can touch the pane only while no bind dialog or setup screen is on
   * top, and Android sends their result before the pane is back. So an add that still waits here is stale (for
   * example, Home left a setup screen in its own task): it ends, and its widget id goes.
   */
  private fun startAdd(view: AppWidgetPaneView, target: Target, info: AppWidgetProviderInfo) {
    cancel()
    pending = Pending(view.pane.id, host.allocateAppWidgetId(), target)
    bind(info)
  }

  /** Florb's own list of the widgets on the phone: preview, name, app and size in cells, with a search field. */
  private fun showProviderList(view: AppWidgetPaneView, target: Target) {
    val all =
      manager.installedProviders.sortedWith(compareBy({ appLabel(it.provider.packageName).lowercase() }, { it.loadLabel(activity.packageManager).lowercase() }))
    if (all.isEmpty()) {
      toast(activity.getString(R.string.app_widgets_none))
      return
    }
    val themed = ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
    val adapter = ProviderAdapter(view, all)
    fun dp(value: Int) = (value * density).toInt()
    val search =
      EditText(themed).apply {
        hint = activity.getString(R.string.app_widgets_search)
        setSingleLine()
        addTextChangedListener(
          object : TextWatcher {
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit

            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit

            override fun afterTextChanged(text: Editable?) = adapter.filter(text?.toString().orEmpty())
          }
        )
      }
    val list = ListView(themed).apply { this.adapter = adapter }
    val content =
      LinearLayout(themed).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(4), dp(20), 0)
        addView(search, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        addView(list, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
      }
    val dialog =
      AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
        .setTitle(R.string.app_widgets_pick_title)
        .setView(content)
        .setNegativeButton(android.R.string.cancel, null)
        .create()
    list.setOnItemClickListener { _, _, position, _ ->
      dialog.dismiss()
      startAdd(view, target, adapter.getItem(position))
    }
    dialog.show()
    // A list of many widgets takes most of the screen; the dialog would wrap it.
    dialog.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, (activity.resources.displayMetrics.heightPixels * 0.8f).toInt())
  }

  /** Binds the pending id to [info]: at once when Android allows it, else after Android's dialog. */
  private fun bind(info: AppWidgetProviderInfo) {
    val add = pending ?: return
    val span = plannedSpan(add, info) ?: return
    val options = sizeOptions(add, info, span)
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
      screenOf(add.paneId)
      activity.startActivityForResult(intent, REQUEST_BIND)
    } catch (_: ActivityNotFoundException) {
      screenOf(null)
      cancel()
    }
  }

  /** Runs the widget's setup screen when it needs one, else adds it. */
  private fun configureOrAdd(info: AppWidgetProviderInfo) {
    val add = pending ?: return
    val span = plannedSpan(add, info) ?: return
    // The widget gets its size before its setup screen and its first update.
    manager.updateAppWidgetOptions(add.appWidgetId, sizeOptions(add, info, span))
    if (needsSetup(info)) {
      try {
        startSetup(add.paneId, add.appWidgetId, info, REQUEST_CONFIGURE)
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

  /** Starts the setup screen of widget [appWidgetId] of pane [paneId]. Throws when Android cannot start it. */
  private fun startSetup(paneId: String, appWidgetId: Int, info: AppWidgetProviderInfo, requestCode: Int) {
    screenOf(paneId)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        host.startAppWidgetConfigureActivityForResult(activity, appWidgetId, 0, requestCode, null)
      } else {
        val intent = Intent(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE).setComponent(info.configure).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
        activity.startActivityForResult(intent, requestCode)
      }
    } catch (error: RuntimeException) {
      screenOf(null)
      throw error
    }
  }

  /**
   * The cells of the pending widget: a free place near the long-pressed cell for a new box, else the box that it joins.
   * Null: no room, or the box is gone (a layout from elsewhere changed the grid); then it says so and ends the add.
   */
  private fun plannedSpan(add: Pending, info: AppWidgetProviderInfo): Span? {
    val view = views[add.paneId] ?: return null.also { cancel() }
    val grid = view.pane.grid
    val span =
      when (val target = add.target) {
        is Target.NewBox -> {
          val (default, limits) = defaultSpan(view, info)
          AppWidgetGrid.placeNew(grid, target.col, target.row, default, limits).also {
            if (it == null) toast(activity.getString(R.string.app_widgets_no_room, info.loadLabel(activity.packageManager), limits.minW, limits.minH))
          }
        }
        is Target.Stack -> grid.box(target.boxId)?.takeIf { it.widgets.size < AppWidgetGrid.STACK.last }?.span
        is Target.Card -> grid.box(target.boxId)?.takeIf { it.widgets.getOrNull(target.index) == info.provider.flattenToString() }?.span
      }
    if (span == null) cancel()
    return span
  }

  /**
   * The size that the widget gets in its place, as widget options. A widget must know its size from the bind on: a
   * Glance widget with no size fails its first update and shows "Can't show content".
   */
  private fun sizeOptions(add: Pending, info: AppWidgetProviderInfo, span: Span): Bundle {
    val view = checkNotNull(views[add.paneId]) { "The pane of an add is gone" }
    val padded = when (val target = add.target) {
      is Target.NewBox -> view.pane.grid.padding
      is Target.Stack -> view.pane.grid.box(target.boxId)?.let(view.pane.grid::paddingOf) ?: view.pane.grid.padding
      is Target.Card -> view.pane.grid.box(target.boxId)?.let(view.pane.grid::paddingOf) ?: view.pane.grid.padding
    }
    val box = view.metrics.box(span)
    val (padW, padH) = padDp(info, padded)
    val width = toDp(box.width) - padW
    val height = toDp(box.height) - padH
    return Bundle().apply {
      putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, width)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, height)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        putParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, arrayListOf(SizeF(width.toFloat(), height.toFloat())))
      }
    }
  }

  private fun finishAdd(info: AppWidgetProviderInfo) {
    val add = pending ?: return
    val view = views[add.paneId]
    val span = plannedSpan(add, info)
    pending = null
    if (view == null || span == null) {
      delete(add.appWidgetId)
      return
    }
    val provider = info.provider.flattenToString()
    val grid = view.pane.grid
    val local = local(view.pane.id)
    when (val target = add.target) {
      is Target.NewBox -> {
        val id = grid.newId()
        commit(view, grid.with(WidgetBox(id, span, listOf(provider))), local + Local(add.appWidgetId, provider, id))
      }
      is Target.Stack -> {
        val box = checkNotNull(grid.box(target.boxId))
        commit(view, grid.with(box.copy(widgets = box.widgets + provider)), local + Local(add.appWidgetId, provider, box.id))
        view.showCard(box.id, box.widgets.size)
      }
      is Target.Card -> {
        // The card can hold a widget id that Android deleted (its app was removed and installed again): the new widget
        // takes its place.
        val dead = (match(view).placed.firstOrNull { it.box.id == target.boxId }?.cards?.getOrNull(target.index) as? Card.Bound)?.widget
        dead?.let { delete(it.appWidgetId) }
        commit(view, grid, local.filter { it != dead } + Local(add.appWidgetId, provider, target.boxId))
        view.showCard(target.boxId, target.index)
      }
    }
  }

  /** Ends the pending add without a widget. */
  private fun cancel() {
    pending?.let { delete(it.appWidgetId) }
    pending = null
  }

  /** The result of the bind dialog or a setup screen. False for a request that is not about widgets. */
  fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
    if (requestCode == REQUEST_RECONFIGURE) return true
    if (requestCode != REQUEST_BIND && requestCode != REQUEST_CONFIGURE) return false
    val add = pending
    val id = data?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1)?.takeIf { it != -1 } ?: add?.appWidgetId
    if (add == null || id != add.appWidgetId) {
      // An add that this launcher no longer knows (the activity started again, or a newer add replaced it): drop its
      // widget. A newer add keeps going.
      id?.let(::delete)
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

  // --- The menu of a box --------------------------------------------------------------------------------------

  override fun boxMenu(view: AppWidgetPaneView, boxId: String, card: Int, anchor: View): PopupMenu? {
    val grid = view.pane.grid
    val box = grid.box(boxId) ?: return null
    val shown = match(view).placed.firstOrNull { it.box.id == boxId }?.cards?.getOrNull(card)
    val appWidgetId = (shown as? Card.Bound)?.widget?.appWidgetId
    val info = appWidgetId?.let { manager.getAppWidgetInfo(it) }
    val menu = PopupMenu(ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault), anchor, Gravity.CENTER)
    fun item(text: Int, run: () -> Unit) = menu.menu.add(text).setOnMenuItemClickListener { run(); true }
    if (limits(view, boxId) != null) item(R.string.app_widgets_resize) { view.startResize(boxId) }
    if (box.widgets.size < AppWidgetGrid.STACK.last) item(R.string.app_widgets_add_stack) { showProviderList(view, Target.Stack(boxId)) }
    menu.menu.add(R.string.app_widgets_padding).apply {
      isCheckable = true
      isChecked = grid.paddingOf(box)
      setOnMenuItemClickListener {
        val padded = !grid.paddingOf(box)
        commit(view, grid.with(box.copy(padding = padded.takeIf { it != grid.padding })))
        true
      }
    }
    val corners = menu.menu.addSubMenu(R.string.app_widgets_corners)
    corners.add(activity.getString(R.string.app_widgets_corners_pane, grid.radiusDp)).setOnMenuItemClickListener { commit(view, grid.with(box.copy(radiusDp = null))); true }
    for (radius in CORNER_CHOICES_DP) {
      val text = if (radius == 0) activity.getString(R.string.app_widgets_corners_none) else activity.getString(R.string.app_widgets_corners_dp, radius)
      corners.add(text).setOnMenuItemClickListener { commit(view, grid.with(box.copy(radiusDp = radius))); true }
    }
    if (info != null && canReconfigure(info)) {
      item(R.string.app_widgets_reconfigure) {
        try {
          startSetup(view.pane.id, appWidgetId, info, REQUEST_RECONFIGURE)
        } catch (_: RuntimeException) {
          toast(activity.getString(R.string.pane_no_handler, info.loadLabel(activity.packageManager)))
        }
      }
    }
    if (box.widgets.size > 1) item(R.string.app_widgets_remove_card) { removeCard(view, boxId, card) }
    item(R.string.app_widgets_remove) { removeBox(view, boxId) }
    menu.show()
    return menu
  }

  /** Removes card [card] of a stack, and its widget. */
  private fun removeCard(view: AppWidgetPaneView, boxId: String, card: Int) {
    val grid = view.pane.grid
    val box = grid.box(boxId) ?: return
    if (card !in box.widgets.indices || box.widgets.size < 2) return
    val gone = (match(view).placed.firstOrNull { it.box.id == boxId }?.cards?.getOrNull(card) as? Card.Bound)?.widget
    gone?.let { delete(it.appWidgetId) }
    commit(view, grid.with(box.copy(widgets = box.widgets.filterIndexed { index, _ -> index != card })), local(view.pane.id).filter { it != gone })
  }

  private fun removeBox(view: AppWidgetPaneView, boxId: String) {
    val gone = local(view.pane.id).filter { it.boxId == boxId }
    gone.forEach { delete(it.appWidgetId) }
    commit(view, view.pane.grid.without(boxId), local(view.pane.id) - gone.toSet())
  }

  // --- Pin requests ---------------------------------------------------------------------------------------------

  /**
   * An app asked to add a widget (`requestPinAppWidget`, only while Florb is the default Home app). It goes to the
   * first free place of the first Android widget pane of [panes] where it fits. Returns what to tell the person.
   */
  @RequiresApi(Build.VERSION_CODES.O)
  fun acceptPin(request: LauncherApps.PinItemRequest, panes: List<AppWidgetPane>): String {
    val info = request.getAppWidgetProviderInfo(activity) ?: return activity.getString(R.string.app_widgets_none)
    val pane = panes.firstOrNull() ?: return activity.getString(R.string.app_widgets_pin_no_pane)
    val view = views[pane.id] ?: return activity.getString(R.string.app_widgets_pin_not_running)
    val grid = view.pane.grid
    if (grid.boxes.size >= AppWidgetGrid.ITEMS_LIMIT) return activity.getString(R.string.app_widgets_full, AppWidgetGrid.ITEMS_LIMIT)
    val label = info.loadLabel(activity.packageManager)
    val (default, limits) = defaultSpan(view, info)
    val span = AppWidgetGrid.placeNew(grid, 0, 0, default, limits) ?: return activity.getString(R.string.app_widgets_no_room, label, limits.minW, limits.minH)
    val id = host.allocateAppWidgetId()
    if (!request.accept(Bundle().apply { putInt(AppWidgetManager.EXTRA_APPWIDGET_ID, id) })) {
      delete(id)
      return activity.getString(R.string.app_widgets_none)
    }
    val add = Pending(pane.id, id, Target.NewBox(span.col, span.row))
    manager.updateAppWidgetOptions(id, sizeOptions(add, info, span))
    val boxId = grid.newId()
    val provider = info.provider.flattenToString()
    commit(view, grid.with(WidgetBox(boxId, span, listOf(provider))), local(pane.id) + Local(id, provider, boxId))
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

  /** The rows of Florb's widget list; [filter] keeps the widgets whose name or app holds the text. */
  private inner class ProviderAdapter(private val view: AppWidgetPaneView, private val all: List<AppWidgetProviderInfo>) : BaseAdapter() {
    private val labels = all.associateWith { it.loadLabel(activity.packageManager).toString() to appLabel(it.provider.packageName) }
    private var shown = all

    fun filter(text: String) {
      val query = text.trim().lowercase()
      shown = if (query.isEmpty()) all else all.filter { info -> labels.getValue(info).let { (label, app) -> query in label.lowercase() || query in app.lowercase() } }
      notifyDataSetChanged()
    }

    override fun getCount() = shown.size

    override fun getItem(position: Int): AppWidgetProviderInfo = shown[position]

    override fun getItemId(position: Int) = position.toLong()

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
      val row = convertView as? LinearLayout ?: newRow(parent.context)
      val info = shown[position]
      val dpi = activity.resources.displayMetrics.densityDpi
      (row.getChildAt(0) as ImageView).setImageDrawable(info.loadPreviewImage(activity, dpi) ?: info.loadIcon(activity, dpi))
      val texts = row.getChildAt(1) as LinearLayout
      val (label, app) = labels.getValue(info)
      val (span) = defaultSpan(view, info)
      (texts.getChildAt(0) as TextView).text = label
      (texts.getChildAt(1) as TextView).text = activity.getString(R.string.app_widgets_pick_detail, app, span.first, span.second)
      return row
    }

    private fun newRow(context: Context): LinearLayout {
      fun dp(value: Int) = (value * density).toInt()
      return LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(10), 0, dp(10))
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

    override fun onProvidersChanged() = Guard.run("widget providers changed") { onProvidersChange() }
  }

  companion object {
    private const val TAG = "FlorbAppWidgets"
    private const val PREFS = "florb-app-widgets"
    /** The one widget host of Florb. Never change it: Android keeps the widgets of a host by this id. */
    private const val HOST_ID = 0x464c
    private const val REQUEST_BIND = 0x4a2
    private const val REQUEST_CONFIGURE = 0x4a3
    private const val REQUEST_RECONFIGURE = 0x4a4
    /** The longest label in the widget report: the same as the server's limit. */
    private const val REPORT_TEXT_LIMIT = 200
    /** The corner radii of a box's menu, in dp, besides the pane's own. */
    private val CORNER_CHOICES_DP = listOf(0, 8, 16, 24, 32)
  }
}
