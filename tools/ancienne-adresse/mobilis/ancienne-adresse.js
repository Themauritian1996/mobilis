// Ancienne adresse GitHub Pages : garde les liens des patients (#/rx/CODE) et propose de transférer les données locales.
(function () {
  var NEW = 'https://mobilis-96a.pages.dev';
  var target = NEW + '/' + location.search + location.hash;
  var $ = function (id) {
    return document.getElementById(id);
  };
  if ('serviceWorker' in navigator)
    navigator.serviceWorker.getRegistrations().then(function (rs) {
      rs.forEach(function (r) {
        r.unregister();
      });
    });
  var items = {},
    local = null;
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('mobilis.') === 0) items[k] = localStorage.getItem(k);
    }
    local = JSON.parse(items['mobilis.data.local'] || items['mobilis.data.anon'] || 'null');
  } catch (e) {
    items = {};
  }
  var records = []; // dossiers cliniques v2 (IndexedDB)
  function readRecords(done) {
    if (!window.indexedDB) return done();
    var created = false,
      rq;
    try {
      rq = indexedDB.open('mobilis-v2');
    } catch (e) {
      return done();
    }
    rq.onupgradeneeded = function () {
      created = true;
    };
    rq.onerror = function () {
      done();
    };
    rq.onsuccess = function () {
      var db = rq.result;
      if (created || !db.objectStoreNames.contains('kv')) {
        db.close();
        if (created) indexedDB.deleteDatabase('mobilis-v2');
        return done();
      }
      var cur = db.transaction('kv').objectStore('kv').openCursor();
      cur.onerror = function () {
        done();
      };
      cur.onsuccess = function () {
        var c = cur.result;
        if (!c) {
          db.close();
          return done();
        }
        if (typeof c.key === 'string' && typeof c.value === 'string' && c.key.indexOf('mobilis.v2.') === 0)
          records.push([c.key, c.value]);
        c.continue();
      };
    };
  }
  readRecords(function () {
    // Données propres à cet appareil (sans compte) : un compte Google / courriel retrouve les siennes en se connectant.
    var mine =
      records.length ||
      (local && (local.profile || (local.sessions || []).length)) ||
      Object.keys(items).some(function (k) {
        return k.indexOf('mobilis.v2.') === 0;
      });
    if (!mine || items['mobilis.moved']) {
      location.replace(target);
      return;
    }
    $('m').hidden = false;
    $('go').href = target;
    $('save').onclick = function () {
      var d = local || {};
      var out = {
        app: 'mobilis-backup',
        v: 1,
        exported: new Date().toISOString(),
        user: 'local',
        profile: d.profile || null,
        sessions: d.sessions || [],
        journal: d.journal || [],
      };
      // Dossiers cliniques et programmes de cet appareil : même format que src/services/db/backup.ts, sans clé IA.
      var docs = [];
      records
        .concat(
          Object.keys(items)
            .filter(function (k) {
              return k.indexOf('mobilis.v2.') === 0;
            })
            .map(function (k) {
              return [k, items[k]];
            }),
        )
        .forEach(function (r) {
          if (r[0].indexOf('mobilis.v2.local.') !== 0) return;
          try {
            var e = JSON.parse(r[1]);
            if (e && e.col && e.doc && !e.foreign) docs.push({ col: e.col, doc: e.doc });
          } catch (err) {
            /* entrée illisible : ignorée */
          }
        });
      if (docs.length) out.records = { v: 1, uid: 'local', gait: true, docs: docs };
      try {
        var rx = JSON.parse(items['mobilis.myRx'] || '[]').map(function (x) {
          var y = Object.assign({}, x);
          delete y.ai;
          delete y.packed;
          return y;
        });
        if (rx.length) out.programs = rx;
      } catch (err) {
        /* aucun programme */
      }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
      a.download = 'mobilis-sauvegarde.json';
      a.click();
    };
    var w = null;
    $('move').onclick = function () {
      w = window.open(NEW + '/transfert.html', 'mobilis-transfert');
      $('s').textContent = w ? 'Transfert…' : 'Fenêtre bloquée : autorise les fenêtres pour ce site. / Pop-up blocked.';
    };
    addEventListener('message', function (e) {
      if (e.origin !== NEW || !w || e.source !== w) return;
      if (e.data && e.data.type === 'mobilis-transfer-ready')
        w.postMessage({ type: 'mobilis-transfer', items: items, records: records }, NEW);
      if (e.data && e.data.type === 'mobilis-transfer-result') {
        if (e.data.status === 'ok') {
          localStorage.setItem('mobilis.moved', '1'); // rien n'est effacé ici
          $('s').textContent = 'Terminé. / Done.';
          $('go').textContent = 'Ouvrir Mobilis / Open Mobilis';
        } else
          $('s').textContent =
            'Transfert impossible : garde une copie de sauvegarde, puis restaure-la à la nouvelle adresse. / Could not move: save a backup, then restore it at the new address.';
      }
    });
  });
})();
