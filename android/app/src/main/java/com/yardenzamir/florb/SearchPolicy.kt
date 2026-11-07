package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject

/**
 * The parts of the search settings that the phone applies when it builds an intent (README R64): the app for each
 * kind of action, the apps that never handle a kind, the apps hidden from search, and the web search engine. The page
 * shows the same rules (web/launcher/src/searchSettings.ts), but only this check counts: a page cannot go around it.
 * No Android types, so JVM tests cover it.
 */
object SearchPolicy {
  enum class Kind(val json: String) {
    CALL("call"),
    MESSAGE("message"),
    EMAIL("email"),
    NAVIGATE("navigate"),
    LINK("link"),
    WEB("web"),
  }

  /** The key of the launcher data (`SEARCH_SETTINGS_KEY` in searchSettings.ts). */
  const val KEY = "searchSettings"

  /** The same limits as `HANDLER_APPS_LIMIT` and `TEMPLATE_LIMIT` in searchSettings.ts. */
  const val APPS_LIMIT = 100
  const val TEMPLATE_LIMIT = 500
  const val GOOGLE = "https://www.google.com/search?q=%s"
  private val ENGINES = mapOf("google" to GOOGLE, "duckduckgo" to "https://duckduckgo.com/?q=%s", "kagi" to "https://kagi.com/search?q=%s")

  data class Handlers(val defaults: Map<Kind, String>, val blocked: Map<Kind, Set<String>>, val hidden: Set<String>) {
    /** True when [app] may act for [kind]: not hidden and not blocked for it. */
    fun allows(kind: Kind, app: String): Boolean = app !in hidden && app !in blocked[kind].orEmpty()
  }

  data class Settings(val handlers: Handlers, val webTemplate: String)

  val DEFAULTS = Settings(Handlers(emptyMap(), emptyMap(), emptySet()), GOOGLE)

  /** The rule of `isEngineTemplate` in searchSettings.ts. */
  fun isTemplate(value: String): Boolean =
    value.length <= TEMPLATE_LIMIT &&
      value.startsWith("https://") &&
      value.length > "https://".length &&
      value.contains("%s") &&
      value.none { it <= ' ' || it == '"' || it == '<' || it == '>' || it == '\\' }

  /**
   * The settings of the stored value `searchSettings`, or [DEFAULTS] for none. Reads only `handlers` and `engine`; the
   * page checks the rest. Throws [IllegalArgumentException] for a value of another shape.
   */
  fun parse(value: Any?): Settings {
    if (value == null || value == JSONObject.NULL) return DEFAULTS
    require(value is JSONObject) { "searchSettings is not an object" }
    return Settings(handlers(value.opt("handlers")), engine(value.opt("engine")))
  }

  private fun kindOf(name: String): Kind = Kind.entries.firstOrNull { it.json == name } ?: throw IllegalArgumentException("$name is not a kind of action")

  private fun packages(value: Any?, what: String): Set<String> {
    require(value is JSONArray && value.length() <= APPS_LIMIT) { "$what is not a list of at most $APPS_LIMIT package names" }
    val list = (0 until value.length()).map { value.opt(it) }
    require(list.all { it is String && BridgeMessages.isPackageName(it) }) { "$what holds something that is not a package name" }
    return list.map { it as String }.toSet()
  }

  private fun handlers(value: Any?): Handlers {
    if (value == null) return DEFAULTS.handlers
    require(value is JSONObject) { "handlers is not an object" }
    val defaults = (value.optJSONObject("defaults") ?: JSONObject()).let { json ->
      json.keys().asSequence().associate { name ->
        val app = json.opt(name)
        require(app is String && BridgeMessages.isPackageName(app)) { "handlers.defaults.$name is not a package name" }
        kindOf(name) to app
      }
    }
    val blocked = (value.optJSONObject("blocked") ?: JSONObject()).let { json ->
      json.keys().asSequence().associate { name -> kindOf(name) to packages(json.opt(name), "handlers.blocked.$name") }
    }
    val hidden = if (value.has("hidden")) packages(value.opt("hidden"), "handlers.hidden") else emptySet()
    return Handlers(defaults, blocked, hidden)
  }

  private fun engine(value: Any?): String {
    if (value == null) return GOOGLE
    require(value is JSONObject) { "engine is not an object" }
    val kind = value.optString("kind")
    if (kind == "custom") {
      val template = value.optString("template")
      require(isTemplate(template)) { "engine.template is not an https address with %s" }
      return template
    }
    return ENGINES[kind] ?: throw IllegalArgumentException("engine.kind $kind is unknown")
  }

  /** The address of a web search: the template with the query in place of each `%s`. [encode] is `Uri.encode`. */
  fun webAddress(template: String, query: String, encode: (String) -> String): String = template.split("%s").joinToString(encode(query))

  /** The kind of a typed action (README R54). */
  fun kindOf(action: SearchRules.QuickAction): Kind =
    when (action) {
      SearchRules.QuickAction.CALL -> Kind.CALL
      SearchRules.QuickAction.MESSAGE, SearchRules.QuickAction.WHATSAPP -> Kind.MESSAGE
      SearchRules.QuickAction.EMAIL -> Kind.EMAIL
      SearchRules.QuickAction.BROWSE -> Kind.LINK
      SearchRules.QuickAction.MAPS, SearchRules.QuickAction.NAVIGATE, SearchRules.QuickAction.WAZE -> Kind.NAVIGATE
    }

  /** The kind of an action on a contact detail (README R53), or null for one that opens the contact card. */
  fun kindOf(detail: ContactDetails.Kind, action: ContactDetails.Action): Kind? =
    when (detail) {
      ContactDetails.Kind.PHONE -> if (action == ContactDetails.Action.CALL) Kind.CALL else Kind.MESSAGE
      ContactDetails.Kind.EMAIL -> Kind.EMAIL
      ContactDetails.Kind.ADDRESS -> Kind.NAVIGATE
      ContactDetails.Kind.WEBSITE -> Kind.LINK
      ContactDetails.Kind.APP -> Kind.MESSAGE
      ContactDetails.Kind.EVENT, ContactDetails.Kind.NOTE -> null
    }

  sealed interface Choice {
    /** Open in this app ([android.content.Intent.setPackage]). */
    data class App(val packageName: String) : Choice

    /** Leave the intent as it is: Android's default app, or its own chooser when there is none. */
    data object AndroidDefault : Choice

    /** Android's chooser with only these apps. */
    data class Chooser(val allowed: List<String>) : Choice

    /** The settings block every app that can do it. */
    data object Nobody : Choice
  }

  /**
   * The app for an intent of [kind]. [candidates]: the apps that can open it, in Android's order. [androidDefault]: the
   * app that Android opens it in, or null when Android would ask. The person's default comes first, then Android's
   * default, then the only allowed app, then a chooser of the allowed apps.
   */
  fun choose(kind: Kind, candidates: List<String>, androidDefault: String?, handlers: Handlers): Choice {
    val all = candidates.distinct()
    val allowed = all.filter { handlers.allows(kind, it) }
    if (allowed.isEmpty()) return Choice.Nobody
    handlers.defaults[kind]?.takeIf { it in allowed }?.let { return Choice.App(it) }
    if (androidDefault != null && androidDefault in allowed) return Choice.AndroidDefault
    if (allowed.size == 1) return Choice.App(allowed.single())
    // Android's own chooser shows every candidate: only when none is blocked.
    return if (androidDefault == null && allowed.size == all.size) Choice.AndroidDefault else Choice.Chooser(allowed)
  }
}
