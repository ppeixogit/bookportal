const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
for (const q of ['10-dance', '10 Dance', 'ten dance', '10-dance-01']) {
  const r = await fetch('https://www.estantevirtual.com.br/busca?q=' + encodeURIComponent(q), { headers: { 'user-agent': UA, accept: 'text/html' } });
  const t = await r.text();
  const links = [...new Set([...t.matchAll(/href="(\/livro\/[^"]+)"/g)].map((m) => m[1]))].slice(0, 6);
  console.log(`q=${JSON.stringify(q)} status=${r.status} links=${JSON.stringify(links)}`);
}
