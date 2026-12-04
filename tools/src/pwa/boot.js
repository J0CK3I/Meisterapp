/* Meister-Lernapp (eigenständig): entsperren, Inhalte entschlüsseln, App starten */
(function(){
  var KEYK = "ml-key", root = document.getElementById("app");
  var st = document.createElement("style"); st.textContent = "body.locked .tabs{display:none}"; document.head.appendChild(st);
  if("serviceWorker" in navigator){ navigator.serviceWorker.register("sw.js").catch(function(){}); }
  function b64(s){ return Uint8Array.from(atob(s), function(c){ return c.charCodeAt(0); }); }
  function ub64(u){ var s = ""; for(var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
  function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); }
  async function derive(pass, pkg){
    var base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass.normalize("NFC").trim().toLowerCase()), "PBKDF2", false, ["deriveBits"]);
    var bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64(pkg.salt), iterations: pkg.iter }, base, 256);
    return new Uint8Array(bits);
  }
  async function decrypt(raw, pkg){
    var key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(pkg.iv) }, key, b64(pkg.ct));
    var stream = new Blob([pt]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }
  function addScript(src){ return new Promise(function(res, rej){ var s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.body.appendChild(s); }); }
  async function start(raw, pkg){
    var code = await decrypt(raw, pkg);
    await addScript(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
    document.body.classList.remove("locked");
    await addScript("main.js?v=" + encodeURIComponent(pkg.v));
    var f = document.getElementById("appver"); if(f) f.textContent = "Inhalte: Stand " + pkg.date;
  }
  function lock(pkg, msg){
    document.body.classList.add("locked");
    root.innerHTML = '<h1 style="margin-top:28px">Meister-Lernapp</h1>' +
      '<p class="lead">Gib einmal dein App-Passwort ein. Danach öffnet sich die App auf diesem Gerät direkt.</p>' +
      '<form id="unlock"><input id="pw" class="txt" type="password" autocomplete="current-password" placeholder="App-Passwort" aria-label="App-Passwort">' +
      '<button class="primary" id="go">Entsperren</button></form>' +
      '<p class="small" id="pmsg" role="status" style="margin-top:10px;color:var(--bad)">' + (msg ? esc(msg) : "") + '</p>';
    document.getElementById("unlock").onsubmit = async function(e){
      e.preventDefault();
      var pw = document.getElementById("pw").value, m = document.getElementById("pmsg"), b = document.getElementById("go");
      if(!pw.trim()){ m.textContent = "Bitte das Passwort eingeben."; return; }
      b.disabled = true; b.textContent = "Prüfe …"; m.textContent = "";
      try{ var raw = await derive(pw, pkg); await decrypt(raw, pkg); try{ localStorage.setItem(KEYK, ub64(raw)); }catch(x){} root.innerHTML = '<p class="lead" style="margin-top:24px">Lade Inhalte …</p>'; await start(raw, pkg); }
      catch(err){ b.disabled = false; b.textContent = "Entsperren"; m.textContent = "Das Passwort stimmt nicht."; }
    };
  }
  (async function(){
    var pkg;
    try{ var r = await fetch("data.json", { cache: "no-cache" }); if(!r.ok) throw 0; pkg = await r.json(); }
    catch(e){ root.innerHTML = '<p class="lead" style="margin-top:24px">Keine Verbindung und noch keine Inhalte auf diesem Gerät. Öffne die App einmal mit Internet.</p>'; return; }
    if(!window.crypto || !crypto.subtle || typeof DecompressionStream === "undefined"){ root.innerHTML = '<p class="lead" style="margin-top:24px">Dieser Browser ist zu alt für die App. Bitte aktualisiere ihn.</p>'; return; }
    var k = null; try{ k = localStorage.getItem(KEYK); }catch(e){}
    if(k){ try{ await start(b64(k), pkg); return; }catch(e){ /* Passwort geändert */ } }
    lock(pkg, k ? "Die Inhalte wurden neu verschlüsselt. Bitte das neue Passwort eingeben." : "");
  })();
})();
