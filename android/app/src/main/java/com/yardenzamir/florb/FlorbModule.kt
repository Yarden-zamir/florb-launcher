package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.yardenzamir.florb.specs.NativeFlorbSpec
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import org.json.JSONArray
import org.json.JSONObject

/** JavaScript side: `specs/NativeFlorb.ts`. */
class FlorbModule(context: ReactApplicationContext) : NativeFlorbSpec(context) {

  override fun getName(): String = NAME

  private val launcher: MainActivity?
    get() = MainActivity.current

  override fun readConfig(): WritableMap {
    val snapshot = LayoutStore.owner(reactApplicationContext).snapshot()
    return Arguments.createMap().apply {
      putDouble("generation", snapshot.generation.toDouble())
      putString("json", snapshot.json)
    }
  }

  override fun getFocus(): String = Focus.state(reactApplicationContext).pageJson(System.currentTimeMillis()).toString()

  override fun setConfig(json: String, baseGeneration: Double, replaces: String, promise: Promise) {
    val reason = if (replaces.isEmpty()) null else LayoutCopies.Reason.of(replaces)
    // The owner refuses the write when a page wrote since JavaScript read the layout (README R88).
    writeLayout(promise, { owner -> reason?.let { owner.prepareCopy(it, base = baseGeneration.toLong(), next = json) } }) { owner ->
      when (val outcome = owner.commit(LayoutOwner.How.Layout, base = baseGeneration.toLong(), notify = false, replaces = reason) { json }) {
        is LayoutOwner.Outcome.Stored -> JSONObject().put("outcome", "stored").put("generation", outcome.generation)
        is LayoutOwner.Outcome.Changed -> JSONObject().put("outcome", "changed").put("generation", outcome.generation)
        is LayoutOwner.Outcome.Refused -> JSONObject().put("outcome", "refused").put("message", outcome.message)
        else -> throw IllegalStateException("Unexpected outcome $outcome")
      }.toString()
    }
  }

  /**
   * One write of the layout for JavaScript. [write] runs on the UI thread, like every write of the layout (README R88): the
   * write and the views change in one step, and no page write comes between. The disk work waits on another thread:
   * [prepare], for the copy, before it, and the write itself before JavaScript hears of the success.
   */
  private fun writeLayout(promise: Promise, prepare: (LayoutOwner) -> Unit, write: (LayoutOwner) -> String) =
    offThread(promise, layoutWrites) {
      val owner = LayoutStore.owner(reactApplicationContext)
      prepare(owner)
      val task =
        FutureTask {
          val before = owner.generation
          write(owner) to owner.generation.takeIf { it != before }
        }
      UiThreadUtil.runOnUiThread(task)
      val (answer, written) =
        try {
          task.get()
        } catch (error: ExecutionException) {
          throw error.cause as? Exception ?: error
        }
      written?.let(owner::flush)
      answer
    }

  override fun listLayoutCopies(promise: Promise) = offThread(promise) { LayoutStore.owner(reactApplicationContext).copies.toJson().toString() }

  override fun readLayoutCopy(id: String, promise: Promise) = offThread(promise) { LayoutStore.owner(reactApplicationContext).copies.read(id) }

  override fun shareLayout(id: String, promise: Promise) =
    offThread(promise) {
      val owner = LayoutStore.owner(reactApplicationContext)
      LayoutShare.start(reactApplicationContext, if (id.isEmpty()) owner.snapshot().json else owner.copies.read(id))
    }

  // The void methods run on React Native's module thread and answer nothing: a throw there ends the Home process, so
  // each one is guarded (README R79). JavaScript checks its values first (src/store.ts), so a failure is a Florb bug.

  override fun openSettings() =
    Guard.run("openSettings") {
      reactApplicationContext.startActivity(Intent(reactApplicationContext, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openSearchSettings() =
    Guard.run("openSearchSettings") {
      reactApplicationContext.startActivity(
        Intent(reactApplicationContext, MainActivity::class.java).putExtra(MainActivity.EXTRA_SEARCH_SETTINGS, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

  override fun setLauncherApps(json: String) =
    Guard.run("setLauncherApps") {
      LauncherAppList.update(reactApplicationContext, json)
      onUiThread("appsChanged") { launcher?.appsChanged() }
    }

  override fun missingPackages(names: String, promise: Promise) =
    offThread(promise) {
      val list = JSONArray(names)
      JSONArray(GoneApps.missing(reactApplicationContext.packageManager, (0 until list.length()).map { list.getString(it) })).toString()
    }

  override fun changeLauncherData(json: String, promise: Promise) =
    writeLayout(promise, { owner -> owner.prepareCopy(LayoutCopies.Reason.GONE) }) { LayoutStore.changeLauncherData(reactApplicationContext, JSONObject(json)) }

  override fun showPage(x: Double, y: Double) = onUiThread("showPage") { launcher?.showPage(x.toInt(), y.toInt()) }

  override fun pickElements(paneId: String) = onUiThread("pickElements") { launcher?.pickElements(paneId) }

  override fun openAddSite(url: String) =
    Guard.run("openAddSite") {
      val address = url.takeIf { it.isNotEmpty() }
      require(address == null || BridgeMessages.isHttpsAddress(address)) { "The address is not an https address" }
      reactApplicationContext.startActivity(SheetActivity.intent(reactApplicationContext, SheetActivity.Mode.ADD_SITE, address).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openFlorbActions() =
    Guard.run("openFlorbActions") {
      reactApplicationContext.startActivity(SheetActivity.intent(reactApplicationContext, SheetActivity.Mode.ACTIONS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openSignIn(server: String) = onUiThread("openSignIn") { SignInActivity.open(reactApplicationContext, server) }

  private fun onUiThread(label: String, block: () -> Unit) {
    UiThreadUtil.runOnUiThread(Guard.runnable(label, block))
  }

  /** Runs work off the JavaScript thread: rendering a pack for every app, or checking a bundle, takes a moment. */
  private fun offThread(promise: Promise, on: Executor = executor, work: () -> Any?) {
    on.execute {
      try {
        // React Native cannot send a Unit: it would refuse the answer of work that returns nothing.
        promise.resolve(work().takeIf { it != Unit })
      } catch (error: Exception) {
        promise.reject("florb", error.message ?: error.toString(), error)
      }
    }
  }

  // --- Icon packs (IconPacks.kt) ---------------------------------------------------------------------------------

  override fun listIconPacks(promise: Promise) = offThread(promise) { IconPacks.list(reactApplicationContext).toString() }

  override fun saveIconPack(json: String, promise: Promise) = offThread(promise) { IconPacks.save(reactApplicationContext, json) }

  override fun removeIconPack(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.remove(reactApplicationContext, packId) }

  override fun widgetReport(promise: Promise) {
    // The widget host belongs to the UI thread; the report itself reads Android's lists off it.
    UiThreadUtil.runOnUiThread {
      val widgets = launcher?.widgetReporter()
      offThread(promise) { widgets?.report()?.toString() ?: "" }
    }
  }

  override fun readDiagnostics(afterSeq: Double, promise: Promise) =
    offThread(promise) { Diagnostics.after(afterSeq.toLong()).toString() }

  override fun loadIconPack(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.load(reactApplicationContext, packId).toString() }

  override fun listPackIcons(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.names(reactApplicationContext, packId).toString() }

  override fun renderPackIcon(packId: String, name: String, promise: Promise) =
    offThread(promise) { IconPacks.render(reactApplicationContext, packId, name) }

  // --- Signed bundles of the launcher pages (LauncherBundles.kt, README R39) ---------------------------------------

  override fun installLauncherBundle(address: String, text: String, promise: Promise) =
    offThread(promise) {
      LauncherBundles.install(reactApplicationContext, address, text).toString().also { swapWhenHidden() }
    }

  override fun clearLauncherBundle(promise: Promise) =
    offThread(promise) { LauncherBundles.clear(reactApplicationContext).toString().also { swapWhenHidden() } }

  override fun launcherBundleStatus(promise: Promise) = offThread(promise) { LauncherBundles.status(reactApplicationContext).toString() }

  private fun swapWhenHidden() = onUiThread("swapBundleIfHidden") { MainActivity.current?.swapBundleIfHidden() }

  companion object {
    const val NAME = "Florb"
    private val executor = Executors.newFixedThreadPool(3)
    /** The writes of the layout, in order. They never wait for a pack that renders. */
    private val layoutWrites = Executors.newSingleThreadExecutor()
  }
}

/** Opens the notification shade. The public API has no call for this; launchers use the status bar service. */
@SuppressLint("WrongConstant")
fun expandNotifications(context: Context) {
  try {
    val service = context.getSystemService("statusbar")
    service.javaClass.getMethod("expandNotificationsPanel").invoke(service)
  } catch (_: ReflectiveOperationException) {
    // Not available on this Android build: the swipe does nothing.
  }
}

class FlorbPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == FlorbModule.NAME) FlorbModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
      FlorbModule.NAME to
        ReactModuleInfo(
          name = FlorbModule.NAME,
          className = FlorbModule.NAME,
          canOverrideExistingModule = false,
          needsEagerInit = false,
          isCxxModule = false,
          isTurboModule = true,
        )
    )
  }
}
