package com.yardenzamir.florb.apps

import com.yardenzamir.florb.apps.Uninstalls.Presence.ABSENT
import com.yardenzamir.florb.apps.Uninstalls.Presence.PRESENT
import com.yardenzamir.florb.apps.Uninstalls.Presence.UNKNOWN
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R86: a wrong "uninstalled" removes tiles from the layout and from the sync server. */
class UninstallsTest {
  private val gone = AppKey("com.gone")
  private val work = AppKey("com.gone", 10)

  private class FakePhone : Uninstalls.Phone {
    override val self = AppKey("com.florb")
    val has = hashMapOf(self to PRESENT)
    val ready = hashSetOf(0L, 10L)
    var asked = 0
    var onAsk: (AppKey) -> Unit = {}

    override fun ready(profile: Long) = profile in ready

    override fun presence(app: AppKey): Uninstalls.Presence {
      asked++
      onAsk(app)
      return has[app] ?: ABSENT
    }
  }

  private val phone = FakePhone()
  private val uninstalls = Uninstalls(phone).apply { had(listOf(gone, work, AppKey("com.stays"))) }
  private val nothing = emptySet<AppKey>()

  @Test
  fun `an app that the phone had and does not have any more is absent`() {
    phone.has[AppKey("com.stays")] = PRESENT
    assertEquals(setOf(gone, work), uninstalls.absent(listOf(gone, work, AppKey("com.stays"))))
  }

  @Test
  fun `an app that this phone never had stays - a new phone, a test device, a layout from elsewhere`() {
    assertEquals(nothing, uninstalls.absent(listOf(AppKey("com.other"), AppKey("com.other", 10))))
    assertEquals(nothing, Uninstalls(phone).absent(listOf(gone)))
    assertEquals(0, phone.asked)
  }

  @Test
  fun `had in one profile says nothing about another`() {
    val fresh = Uninstalls(phone).apply { had(listOf(gone)) }
    assertEquals(setOf(gone), fresh.absent(listOf(gone, work)))
  }

  @Test
  fun `a locked, paused or removed profile has no uninstalled apps`() {
    phone.ready.remove(10)
    uninstalls.removed(work)
    assertEquals(setOf(gone), uninstalls.absent(listOf(gone, work)))
  }

  @Test
  fun `a profile that locks during the question has none either`() {
    phone.onAsk = { if (it == work) phone.ready.remove(10) }
    assertEquals(nothing, uninstalls.absent(listOf(work)))
  }

  @Test
  fun `no answer, a wrong answer about Florb itself, and an exception are no uninstall`() {
    phone.has[gone] = UNKNOWN
    assertEquals(nothing, uninstalls.absent(listOf(gone)))
    phone.has[gone] = ABSENT
    for (self in listOf(ABSENT, UNKNOWN)) {
      phone.has[phone.self] = self
      assertEquals(nothing, uninstalls.absent(listOf(gone)))
    }
    phone.has[phone.self] = PRESENT
    phone.onAsk = { if (it == gone) throw SecurityException("no") }
    assertEquals(nothing, uninstalls.absent(listOf(gone)))
    phone.onAsk = { throw IllegalStateException("the package manager died") }
    assertEquals(nothing, uninstalls.absent(listOf(gone, work)))
  }

  @Test
  fun `an app on storage that is out stays until the storage is back or Android removes the app`() {
    uninstalls.unavailable(gone)
    assertEquals(nothing, uninstalls.absent(listOf(gone)))
    uninstalls.present(gone)
    assertEquals(setOf(gone), uninstalls.absent(listOf(gone)))
    uninstalls.unavailable(gone)
    uninstalls.removed(gone)
    assertEquals(setOf(gone), uninstalls.absent(listOf(gone)))
  }

  @Test
  fun `only Android's word that it removed the app makes a second look needless`() {
    assertFalse(uninstalls.confirmed(gone))
    uninstalls.removed(gone)
    assertTrue(uninstalls.confirmed(gone))
    assertFalse(uninstalls.confirmed(work))
    // A reinstall takes it back.
    uninstalls.present(gone)
    assertFalse(uninstalls.confirmed(gone))
  }

  @Test
  fun `a second screen of an app goes only with the app`() {
    val second = AppKey("com.gone", 0, AppKey.screenOf("com.gone.Second"))
    phone.has[gone] = PRESENT
    assertEquals(nothing, uninstalls.absent(listOf(second)))
    phone.has[gone] = ABSENT
    assertEquals(setOf(second), uninstalls.absent(listOf(second)))
  }

  @Test
  fun `the apps that the phone had stay known for the next run`() {
    assertFalse(uninstalls.had(listOf(gone)))
    assertTrue(uninstalls.had(listOf(AppKey("com.new", 0, "1a2b3c4d"))))
    assertTrue(AppKey("com.new") in uninstalls.known())
  }
}
