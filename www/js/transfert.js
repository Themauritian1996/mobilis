// Reçoit les données locales de l'ancienne adresse (GitHub Pages) lors du passage en privé : tools/ancienne-adresse.
// Seule cette origine est acceptée. Une donnée déjà présente ici n'est jamais remplacée.
(function () {
  var FROM = 'https://themauritian1996.github.io';
  var msg = document.getElementById('msg');
  if (!window.opener) {
    msg.textContent = 'Rien à transférer. / Nothing to move.';
    return;
  }
  var done = false;
  // Même base que src/services/db/local/records-kv.ts (mobilis-v2, version 1, magasin kv).
  function putRecords(records, cb) {
    if (!records.length) return cb(true);
    var rq;
    try {
      rq = indexedDB.open('mobilis-v2', 1);
    } catch (err) {
      return cb(false);
    }
    rq.onupgradeneeded = function () {
      if (!rq.result.objectStoreNames.contains('kv')) rq.result.createObjectStore('kv');
    };
    rq.onerror = function () {
      cb(false);
    };
    rq.onsuccess = function () {
      var tx = rq.result.transaction('kv', 'readwrite');
      var st = tx.objectStore('kv');
      records.forEach(function (r) {
        var g = st.get(r[0]);
        g.onsuccess = function () {
          if (g.result === undefined) st.put(r[1], r[0]);
        };
      });
      tx.oncomplete = function () {
        rq.result.close();
        cb(true);
      };
      tx.onabort = tx.onerror = function () {
        cb(false);
      };
    };
  }
  window.addEventListener('message', function (e) {
    if (done || e.origin !== FROM || e.source !== window.opener) return;
    var d = e.data;
    if (!d || d.type !== 'mobilis-transfer' || !d.items || typeof d.items !== 'object') return;
    done = true;
    var keys = Object.keys(d.items).filter(function (k) {
      return k.indexOf('mobilis.') === 0 && typeof d.items[k] === 'string';
    });
    var has = function (k) {
      return localStorage.getItem(k) !== null;
    };
    // Données de santé déjà présentes ici : tout refuser plutôt que mélanger deux dossiers.
    var conflict = keys.some(function (k) {
      return k.indexOf('mobilis.data.') === 0 && has(k);
    });
    var finish = function (status) {
      e.source.postMessage({ type: 'mobilis-transfer-result', status: status }, FROM);
      if (status === 'ok') {
        msg.textContent = 'Tes données sont transférées. / Your data has been moved.';
        setTimeout(function () {
          location.replace('./');
        }, 1200);
      } else {
        msg.textContent =
          status === 'conflict'
            ? 'Il y a déjà des données Mobilis ici : rien n’a été remplacé. Utilise la copie de sauvegarde. / Mobilis data already exists here: nothing was replaced. Use the backup file.'
            : 'Le transfert a échoué : rien n’a été changé. Utilise la copie de sauvegarde. / The move failed: nothing was changed. Use the backup file.';
      }
    };
    if (conflict) return finish('conflict');
    var records = (Array.isArray(d.records) ? d.records : []).filter(function (r) {
      return Array.isArray(r) && typeof r[0] === 'string' && r[0].indexOf('mobilis.v2.') === 0 && typeof r[1] === 'string';
    });
    // Dossiers cliniques d'abord (une seule transaction : tout ou rien), réglages et séances ensuite.
    putRecords(records, function (ok) {
      if (!ok) return finish('error');
      var added = [];
      try {
        keys.forEach(function (k) {
          if (has(k)) return;
          localStorage.setItem(k, d.items[k]);
          added.push(k);
        });
      } catch (err) {
        added.forEach(function (k) {
          localStorage.removeItem(k);
        });
        return finish('error');
      }
      finish('ok');
    });
  });
  window.opener.postMessage({ type: 'mobilis-transfer-ready' }, FROM);
})();
