// Tells PaneView (PageSound.kt) whether this frame plays sound, so a pane with music goes on behind another app and every
// other pane sleeps (README R37). It runs at document start in every frame: a player often sits in a frame of another site.
(function () {
  var id = Math.random().toString(36).slice(2);
  var playing = new Set();
  var told = false;
  function tell() {
    var sounds = playing.size > 0;
    if (sounds === told || !window.FlorbPage) return;
    told = sounds;
    window.FlorbPage.postMessage(JSON.stringify({ type: 'sound', frame: id, playing: sounds }));
  }
  function check(media) {
    if (!media.paused && !media.ended && !media.muted && media.volume > 0) playing.add(media);
    else playing.delete(media);
    tell();
  }
  function onEvent(event) { if (event.target instanceof HTMLMediaElement) check(event.target); }
  var events = ['play', 'playing', 'pause', 'ended', 'emptied', 'volumechange'];
  events.forEach(function (name) { document.addEventListener(name, onEvent, true); });
  // `new Audio()` outside the document sends its events to nobody but itself.
  var watched = new WeakSet();
  var play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!watched.has(this)) {
      watched.add(this);
      for (var i = 0; i < events.length; i++) this.addEventListener(events[i], onEvent);
    }
    return play.apply(this, arguments);
  };
  // Web Audio has no "sounds now": a context counts while it runs.
  ['AudioContext', 'webkitAudioContext'].forEach(function (name) {
    var Context = window[name];
    if (!Context) return;
    window[name] = new Proxy(Context, {
      construct: function (target, args, newTarget) {
        var context = Reflect.construct(target, args, newTarget);
        function state() {
          if (context.state === 'running') playing.add(context);
          else playing.delete(context);
          tell();
        }
        context.addEventListener('statechange', state);
        state();
        return context;
      },
    });
  });
  addEventListener('pagehide', function () { playing.clear(); tell(); });
})();
