// Prerendered marketing HTML is in #root on dose.milarch.in/. A signed-in visitor is shown their app instead, so clear it before first paint.
try { if (localStorage.getItem('cipher.token')) document.getElementById('root').replaceChildren(); } catch (e) { /* storage blocked: keep the page */ }
