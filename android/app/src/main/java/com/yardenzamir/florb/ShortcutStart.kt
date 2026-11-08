package com.yardenzamir.florb

/**
 * How Florb opens a shortcut tile or row (README R63). Android lets only the Home app start the shortcuts of other apps
 * (`LauncherApps.hasShortcutHostPermission`), and it never shows a launcher the intents or the persons of a shortcut.
 * So when Florb cannot start the shortcut, it opens what it knows the shortcut stands for: the contact, else the app.
 * No Android types, so JVM tests cover it.
 */
object ShortcutStart {
  sealed interface Way {
    /** `LauncherApps.startShortcut`. */
    data object Shortcut : Way

    /** The contact card of [lookupKey], in [packageName] when that app opens contacts, else in the default contacts app. */
    data class Contact(val lookupKey: String, val packageName: String?) : Way

    /** The app's main screen. */
    data object App : Way
  }

  /**
   * What the phone knows when the tile is tapped. [contactKey]: the contact that the shortcut stands for ([contactKey]
   * function), or null. [appOpensContacts]: the shortcut's app [packageName] opens a contact card.
   */
  data class Facts(val packageName: String, val hostPermission: Boolean, val contactKey: String?, val appOpensContacts: Boolean)

  /** The ways to try, in order. The app is always the last one. */
  fun ways(facts: Facts): List<Way> = buildList {
    if (facts.hostPermission) add(Way.Shortcut)
    facts.contactKey?.let { add(Way.Contact(it, facts.packageName.takeIf { facts.appOpensContacts })) }
    add(Way.App)
  }

  /**
   * The contact that a shortcut stands for. Google Contacts names its shortcuts by the contact's lookup key, so the
   * shortcut id is the key when the address book has that contact. [isContact] checks a key in the address book; it is
   * null without Contacts access, and then only an app that opens contacts gets its id taken as a key: that app shows
   * the contact, or says that it is gone.
   */
  fun contactKey(shortcutId: String, isContact: ((String) -> Boolean)?, appOpensContacts: Boolean): String? {
    if (shortcutId.isEmpty() || shortcutId.length > BridgeMessages.CONTACT_KEY_LIMIT) return null
    return when {
      isContact != null -> shortcutId.takeIf(isContact)
      appOpensContacts -> shortcutId
      else -> null
    }
  }

  /** `opened` of the reply (`ShortcutStart` in protocol.ts). */
  fun name(way: Way): String =
    when (way) {
      Way.Shortcut -> "shortcut"
      is Way.Contact -> "contact"
      Way.App -> "app"
    }
}
