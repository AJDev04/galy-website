(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const rustig = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Tijd in Brussel. Testen kan met ?datum=2027-01-05T14:00 */
  const test = new URLSearchParams(location.search).get('datum');
  const nu = (() => {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(test || '')) return { dag: test.slice(0, 10), min: +test.slice(11, 13) * 60 + +test.slice(14) };
    const d = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(p => [p.type, p.value]));
    return { dag: `${d.year}-${d.month}-${d.day}`, min: +d.hour * 60 + +d.minute };
  })();
  const weekdag = iso => new Date(iso + 'T12:00Z').getUTCDay();
  const plus = (iso, n) => new Date(Date.parse(iso + 'T12:00Z') + n * 864e5).toISOString().slice(0, 10);
  const uur = m => `${Math.floor(m / 60)}u${m % 60 ? String(m % 60).padStart(2, '0') : ''}`;

  /* Openingsuren: hier aanpassen. Buiten het seizoen toont de kop enkel "Openingsuren". */
  const SEIZOEN = { van: '2026-10-01', tot: '2027-03-28' };
  const GEWOON = { 1: [570, 1080], 2: [570, 1080], 3: [570, 1080], 5: [570, 1080], 6: [570, 1080] };
  const ANDERS = { '2026-12-24': [570, 900], '2026-12-25': null, '2026-12-31': [570, 900], '2027-01-01': null, '2027-01-10': 'extra' };
  const uren = iso => iso in ANDERS ? ANDERS[iso] : GEWOON[weekdag(iso)] || null;
  const DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];

  const status = () => {
    if (nu.dag < SEIZOEN.van || nu.dag > SEIZOEN.tot) return 'Openingsuren';
    const v = uren(nu.dag);
    if (v === 'extra') return 'Vandaag extra open';
    if (v && nu.min < v[1]) return nu.min < v[0] ? `Vandaag open vanaf ${uur(v[0])}` : `Nu open tot ${uur(v[1])}`;
    for (let i = 1; i < 9; i++) {
      const d = plus(nu.dag, i), u = uren(d);
      if (u) return `${i === 1 ? 'Morgen' : DAGEN[weekdag(d)].replace(/^./, c => c.toUpperCase())} ${u === 'extra' ? 'extra open' : `open vanaf ${uur(u[0])}`}`;
    }
    return 'Openingsuren';
  };
  $('[data-status]').textContent = status();
  $(`[data-uren] [data-dag="${weekdag(nu.dag)}"]`)?.classList.add('vandaag');
  if (nu.dag >= SEIZOEN.van && nu.dag <= SEIZOEN.tot) {
    $('[data-urentitel]').textContent = 'De komende zeven dagen';
    for (let i = 0; i < 7; i++) {
      const d = plus(nu.dag, i), v = uren(d);
      $(`[data-uren] [data-dag="${weekdag(d)}"] td`).textContent = v === 'extra' ? 'Extra open' : v ? `${uur(v[0])} tot ${uur(v[1])}` : 'Gesloten';
    }
  }
  const extra = $('[data-uitzonderingen]');
  $$('li', extra).forEach(li => { if (li.dataset.datum < nu.dag) li.remove(); });
  if (!extra.children.length) extra.remove();

  /* Solden: verdwijnt vanzelf na de laatste dag */
  const solden = $('[data-solden]');
  const { van, tot } = solden.dataset;
  if (nu.dag > tot) solden.hidden = true;
  else if (nu.dag >= van) $('[data-soldendatum]').textContent = nu.dag === tot ? 'Laatste dag' : 'Nog tot en met 30\u00a0januari';
  else $('[data-soldendatum]').textContent = nu.dag === plus(van, -1) ? 'Vanaf morgen, tot 30\u00a0januari' : 'Vanaf zaterdag 2\u00a0januari';

  /* Kop en menu */
  const kop = $('[data-kop]'), knop = $('[data-menuknop]');
  kop.classList.add('mee');
  const sneeuw = $('.hero__sneeuw');
  const kleurKop = () => kop.classList.toggle('vast', sneeuw.getBoundingClientRect().top < 70);
  let kopTik;
  addEventListener('scroll', () => { cancelAnimationFrame(kopTik); kopTik = requestAnimationFrame(kleurKop); }, { passive: true });
  kleurKop();
  const menu = open => {
    kop.classList.toggle('open', open);
    knop.setAttribute('aria-expanded', open);
    $('[data-menutekst]').textContent = open ? 'Sluit' : 'Menu';
    document.documentElement.style.overflow = open ? 'hidden' : '';
    $('main').inert = $('footer').inert = open;
  };
  knop.addEventListener('click', () => menu(!kop.classList.contains('open')));
  $$('#menu a').forEach(a => a.addEventListener('click', () => menu(false)));
  addEventListener('keydown', e => { if (e.key === 'Escape' && kop.classList.contains('open')) { menu(false); knop.focus(); } });
  matchMedia('(min-width: 1081px)').addEventListener('change', e => e.matches && menu(false));

  /* Film: staat op Cloudflare Stream, liggend voor grote schermen en staand voor gsm. Speelt enkel in beeld en start niet bij minder beweging of databesparing. */
  const film = $('[data-film]');
  if (!rustig && !navigator.connection?.saveData) {
    const staand = matchMedia('(max-aspect-ratio: 4/5)');
    const adres = () => `https://customer-el0steweaibtzxvs.cloudflarestream.com/${staand.matches ? film.dataset.filmGsm : film.dataset.film}/manifest/video.m3u8`;
    let hls, inBeeld = false;
    const speel = () => { if (inBeeld) film.play().catch(() => {}); };
    const laad = () => {
      film.classList.remove('loopt');
      hls?.destroy();
      if (window.Hls?.isSupported()) {
        /* Meteen in de hoogste kwaliteit starten. Bij een trage verbinding zakt de speler vanzelf. */
        hls = new Hls({ testBandwidth: false, abrEwmaDefaultEstimate: 12e6, maxBufferLength: 30 });
        hls.loadSource(adres());
        hls.attachMedia(film);
      } else film.src = adres();
      speel();
    };
    film.addEventListener('playing', () => film.classList.add('loopt'));
    film.addEventListener('canplay', speel);
    staand.addEventListener('change', laad);
    new IntersectionObserver(([e]) => { inBeeld = e.isIntersecting; inBeeld ? speel() : film.pause(); }).observe(film);
    const speler = document.createElement('script');
    speler.src = 'js/vendor/hls.light.min.js';
    speler.onload = speler.onerror = laad;
    document.head.append(speler);
  }

  /* Aanbod: een rij is enkel open zolang de muis erop staat. Op een touchscreen opent de eerste tik, de tweede gaat naar de pagina. */
  const lijst = $('.rijen'), rijen = $$('[data-rij]', lijst);
  const openRij = r => rijen.forEach(x => x.classList.toggle('open', x === r));
  let rijTik;
  lijst.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'mouse') return;
    clearTimeout(rijTik);
    rijTik = setTimeout(() => openRij($(':focus-visible', lijst)?.closest('[data-rij]') || null), 80);
  });
  document.addEventListener('focusin', e => { if (e.target.matches(':focus-visible') && !lijst.contains(e.target)) openRij(null); });
  addEventListener('pageshow', e => { if (e.persisted) openRij(null); });
  rijen.forEach(r => {
    r.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(rijTik);
      rijTik = setTimeout(openRij, 50, r);
    });
    r.addEventListener('pointerleave', () => clearTimeout(rijTik));
    r.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) openRij(r); });
    $('h3 a', r).addEventListener('click', e => {
      if (r.classList.contains('open') || e.pointerType === 'mouse') return;
      e.preventDefault();
      openRij(r);
    });
  });

  /* Skirek */
  const rek = $('[data-rek]'), baan = $('[data-baan]'), skis = $$('[data-ski]', rek);
  const veld = n => $(`[data-v="${n}"]`, rek);
  let gekozen;
  const kies = a => {
    if (a === gekozen) return;
    gekozen?.removeAttribute('aria-current');
    gekozen = a;
    a.setAttribute('aria-current', 'true');
    ['merk', 'naam', 'niveau', 'lengte', 'radius', 'prijs'].forEach(n => { veld(n).textContent = a.dataset[n]; });
    veld('link').href = a.href;
  };
  const muis = matchMedia('(hover: hover) and (pointer: fine)');
  skis.forEach(a => {
    a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && muis.matches) kies(a); });
    a.addEventListener('focus', () => { if (a.matches(':focus-visible')) kies(a); });
    a.addEventListener('click', e => {
      if (a === gekozen && muis.matches) return;
      e.preventDefault();
      kies(a);
      if (baan.scrollWidth > baan.clientWidth) a.scrollIntoView({ behavior: rustig ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
    });
  });
  const midden = a => { const r = a.getBoundingClientRect(); baan.scrollLeft += r.left + r.width / 2 - innerWidth / 2; };
  const start = baan.scrollWidth > baan.clientWidth ? skis[3] : skis[0];
  kies(start);
  if (start !== skis[0]) $('img', start).decode().catch(() => {}).then(() => midden(start));
  let tik;
  baan.addEventListener('scroll', () => {
    cancelAnimationFrame(tik);
    tik = requestAnimationFrame(() => {
      const m = innerWidth / 2;
      kies(skis.reduce((b, a) => { const r = a.getBoundingClientRect(), d = Math.abs(r.left + r.width / 2 - m); return d < b[1] ? [a, d] : b; }, [skis[0], Infinity])[0]);
    });
  }, { passive: true });
  if (!rustig && rek.getBoundingClientRect().top > innerHeight) {
    rek.classList.add('wacht');
    const kijk = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      kijk.disconnect();
      rek.classList.replace('wacht', 'komt');
      setTimeout(() => rek.classList.remove('komt'), 1200);
    }, { threshold: .15 });
    kijk.observe(rek);
  }

  /* Huurprijs, volgens de tabel op galy.be/nl/verhuur */
  const HUUR = [[35, 55, 65], [50, 90, 110], [75, 150, 175], [95, 180, 215]];
  const huur = $('[data-huur]');
  const reken = () => { $('[data-huurprijs]').textContent = `€\u00a0${HUUR[$('[name=niveau]:checked', huur).value][$('[name=duur]:checked', huur).value]}`; };
  huur.addEventListener('change', reken);
  reken();

  /* Onderhoud: ski of snowboard */
  const atelier = $('[data-atelier]');
  $$('[data-soort]', atelier).forEach(b => b.addEventListener('click', () => {
    atelier.dataset.toon = b.dataset.soort;
    $$('[data-soort]', atelier).forEach(x => x.setAttribute('aria-pressed', x === b));
  }));
})();
