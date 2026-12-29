package com.yardenzamir.florb.apps

/**
 * Which apps a person uninstalled (README R86). A wrong yes removes tiles from the layout, and the sync carries that to
 * the server, so every doubt is a no. An app is gone only when all of this is true:
 * - this phone had the app once ([had]): a new phone, or a layout with apps of another phone, loses nothing;
 * - its profile is there and unlocked, before and after the question;
 * - Android answers, and answers right about Florb itself;
 * - Android does not have the app: not disabled, archived, on storage that is out, or in an install that runs now;
 * - Android said that it removed the app, or the app is still absent [CONFIRM_MS] later.
 *
 * No Android types, so JVM tests cover it.
 */
class Uninstalls(private val phone: Phone) {
  enum class Presence { PRESENT, ABSENT, UNKNOWN }

  interface Phone {
    fun ready(profile: Long): Boolean

    /** Does Android have the app? May throw: that counts as [Presence.UNKNOWN]. */
    fun presence(app: AppKey): Presence

    /** Florb's own package: the check that Android answers right. */
    val self: AppKey
  }

  private val had = HashSet<AppKey>()
  private val removed = HashSet<AppKey>()
  private val unavailable = HashSet<AppKey>()

  /** The phone has these apps, or had them in an earlier run. Answers true when one is new. */
  @Synchronized fun had(apps: Collection<AppKey>): Boolean = had.addAll(apps.map { it.app })

  /** Every app that this phone had, to store for the next run. */
  @Synchronized fun known(): Set<AppKey> = had.toSet()

  /** Android removed the app (never for an update). */
  @Synchronized fun removed(app: AppKey) {
    removed.add(app)
    unavailable.remove(app)
  }

  /** The app was added, changed or came back. */
  @Synchronized fun present(app: AppKey) {
    removed.remove(app)
    unavailable.remove(app)
  }

  /** The storage of the app is out, or Android replaces the app. */
  @Synchronized fun unavailable(app: AppKey) {
    unavailable.add(app)
  }

  /** The apps of [apps] that are absent now, by the rules above without the last one. */
  fun absent(apps: Collection<AppKey>): Set<AppKey> {
    val candidates = synchronized(this) { apps.filter { it.app in had && it.app !in unavailable } }
    if (candidates.isEmpty() || presence(phone.self) != Presence.PRESENT) return emptySet()
    return candidates.filterTo(LinkedHashSet()) { key ->
      phone.ready(key.profile) && presence(key.app) == Presence.ABSENT && phone.ready(key.profile)
    }
  }

  /** True when Android said that it removed the app, so [absent] needs no second look. */
  @Synchronized fun confirmed(app: AppKey): Boolean = app.app in removed

  private fun presence(app: AppKey): Presence =
    try {
      phone.presence(app)
    } catch (_: RuntimeException) {
      Presence.UNKNOWN
    }

  companion object {
    const val CONFIRM_MS = 5000L
  }
}
