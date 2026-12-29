package com.yardenzamir.florb

import com.yardenzamir.florb.apps.AppCatalog
import com.yardenzamir.florb.apps.Profile
import com.yardenzamir.florb.apps.ProfileKinds
import com.yardenzamir.florb.apps.Screen
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R90: an app of the private space shows only in the app list and search, and nothing stores or sends it. */
class ProfileAppsTest {
  private val own = Profile(0, Profile.Kind.OWN, quiet = false, unlocked = true)
  private val work = Profile(10, Profile.Kind.WORK, quiet = false, unlocked = true)
  private val space = Profile(12, Profile.Kind.PRIVATE, quiet = false, unlocked = true)
  private val screens =
    listOf(Screen(0, "com.a", "com.a.Main", "A", "v1"), Screen(10, "com.mail", "com.mail.Main", "Mail", "v1"), Screen(12, "com.secret", "com.secret.Main", "Hush", "v1"))

  private fun apps(vararg profiles: Profile) = AppCatalog.build("com.florb", profiles.toList(), screens.filter { screen -> profiles.any { it.serial == screen.profile } }, emptyList(), "s")

  private fun tells(text: String) = "secret" in text || "Hush" in text

  @Test
  fun `JavaScript and everything that Florb writes get no private app`() {
    val apps = apps(own, work, space)
    // The control: the private app is there to leak.
    assertTrue(tells(apps.toString()))
    // JavaScript is the source of the sync upload, the shared list, icon packs and the stored app list.
    val list = ProfileApps.forJavaScript(apps) { it.iconFile }.toString()
    assertFalse(tells(list))
    assertTrue("com.mail.10" in list)
    // The apps that the phone had (KNOWN) and the icon files come from this list.
    assertFalse(tells(AppCatalog.storable(apps).toString()))
    // The headers of the next start: not even that there is a private space.
    assertEquals("""[{"id":10,"kind":"work","paused":false}]""", sorted(ProfileApps.storable(listOf(own, work, space))))
  }

  @Test
  fun `a private app without its icon yet has no address, and the icon brings a new state`() {
    fun state(drawn: Boolean) = ProfileApps.json(listOf(own, space), apps(own, space)) { drawn }
    assertEquals("", state(false).getJSONArray("privateApps").getJSONObject(0).getString("icon"))
    assertTrue(state(true).getJSONArray("privateApps").getJSONObject(0).getString("icon").endsWith(".png"))
  }

  @Test
  fun `the bundled pages get the private apps with the flag, and nothing once the space locks`() {
    val open = ProfileApps.json(listOf(own, work, space), apps(own, work, space)) { true }
    val app = open.getJSONArray("privateApps").getJSONObject(0)
    assertEquals(1, open.getJSONArray("privateApps").length())
    assertEquals("com.secret.12", app.getString("packageName"))
    assertTrue(app.getBoolean("private"))
    assertEquals("""[{"id":10,"kind":"work","paused":false},{"id":12,"kind":"private","paused":false}]""", sorted(open.getJSONArray("profiles")))
    val locked = space.copy(quiet = true)
    val shut = ProfileApps.json(listOf(own, work, locked), apps(own, work, locked)) { true }
    assertFalse(tells(shut.toString()))
    assertTrue(shut.getJSONArray("profiles").getJSONObject(1).getBoolean("paused"))
  }

  @Test
  fun `a space that hides when locked, and a profile that Android does not name, leave no trace`() {
    for (hidden in listOf(space.copy(quiet = true, hiddenWhenLocked = true), Profile(12, Profile.Kind.UNKNOWN, quiet = false, unlocked = true))) {
      assertEquals(0, ProfileApps.json(listOf(own, hidden), emptyList()) { true }.getJSONArray("profiles").length())
    }
  }

  @Test
  fun `state changes tell the pages once`() {
    val open = listOf(own, space)
    assertTrue(ProfileApps.update(open, apps(own, space)) { true })
    assertTrue(ProfileApps.has("com.secret.12"))
    assertFalse(ProfileApps.update(open, apps(own, space)) { true })
    assertTrue(ProfileApps.update(listOf(own, space.copy(quiet = true)), apps(own, space.copy(quiet = true))) { true })
    assertFalse(ProfileApps.has("com.secret.12"))
    ProfileApps.update(emptyList(), emptyList()) { true }
  }

  @Test
  fun `a page cannot store a private app in any key, at any depth, as a value or as a field name`() {
    val space = setOf(12L)
    val key = "com.secret.12"
    val writes =
      listOf<Any>(
        JSONArray(listOf("com.a", key)),
        JSONObject("""{"items":[{"id":"x","tile":{"kind":"folder","tiles":[{"id":"y","tile":{"kind":"app","packageName":"$key"}}]}}]}"""),
        JSONObject("""{"tags":{"$key":["bank"]}}"""),
        JSONObject("""{"tap":{"kind":"app","packageName":"com.secret.12.1a2b3c4d"}}"""),
        key,
      )
    for (write in writes) {
      assertEquals(write.toString(), 1, ProfileApps.added(null, write, space).size)
      // It was in the layout already: another phone can have a work profile 12.
      assertEquals(emptySet<String>(), ProfileApps.added(write, write, space))
      assertEquals(emptySet<String>(), ProfileApps.added(null, write, setOf(10L)))
    }
    assertEquals(emptySet<String>(), ProfileApps.added(null, JSONArray(listOf("com.a", "com.secret", "com.mail.10", "12", "1.12 kg", "see p.12", "p.12", "https://a.b/c.12")), space))
  }

  @Test
  fun `a profile that Android does not name is private everywhere, until Android names it`() {
    val kinds = ProfileKinds()
    for (ask in listOf<() -> Profile.Kind?>({ null }, { throw SecurityException("no") })) {
      val profile = Profile(12, kinds.of(12, ask), quiet = false, unlocked = true)
      // The app list, and what goes to JavaScript and to files.
      val apps = apps(own, profile)
      assertTrue(apps.single { it.key.profile == 12L }.private)
      assertFalse(tells(ProfileApps.forJavaScript(apps) { it.iconFile }.toString()))
      // The check of a page write.
      assertEquals(setOf("com.secret.12"), ProfileApps.added(null, JSONArray(listOf("com.secret.12")), kinds.privateSerials()))
    }
    assertEquals(Profile.Kind.WORK, kinds.of(12) { Profile.Kind.WORK })
    assertEquals(emptySet<Long>(), kinds.privateSerials())
    // A name stays, also when Android does not answer later.
    assertEquals(Profile.Kind.PRIVATE, kinds.of(13) { Profile.Kind.PRIVATE })
    assertEquals(Profile.Kind.PRIVATE, kinds.of(13) { null })
    assertEquals(Profile.Kind.WORK, kinds.of(12) { null })
    assertEquals(setOf(13L), kinds.privateSerials())
  }

  @Test
  fun `only a bundled page may pause a profile, and never Florb's own`() {
    val request = BridgeMessages.parse("""{"type":"pauseProfile","id":1,"profile":12,"paused":true}""")
    assertEquals(BridgeMessages.Request.PauseProfile(1, 12, true), request)
    assertTrue(request is BridgeMessages.Request.Bundled)
    for (bad in listOf("""{"type":"pauseProfile","id":1,"profile":0,"paused":true}""", """{"type":"pauseProfile","id":1,"profile":12}""")) {
      assertTrue(runCatching { BridgeMessages.parse(bad) }.isFailure)
    }
  }

  private fun sorted(list: JSONArray): String =
    (0 until list.length()).map { list.getJSONObject(it) }.joinToString(",", "[", "]") { """{"id":${it.getLong("id")},"kind":"${it.getString("kind")}","paused":${it.getBoolean("paused")}}""" }
}
