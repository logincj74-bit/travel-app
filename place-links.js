(() => {
  'use strict';
  const prefix = '이청 Trip 장소\n';
  const providers = {
    naver: {
      name: '네이버지도',
      hosts: ['map.naver.com','m.map.naver.com','naver.me','place.naver.com','m.place.naver.com','pcmap.place.naver.com'],
      search: text => 'https://map.naver.com/p/search/' + encodeURIComponent(text),
    },
    kakao: {
      name: '카카오맵',
      hosts: ['map.kakao.com','place.map.kakao.com','kko.to'],
      search: text => 'https://map.kakao.com/link/search/' + encodeURIComponent(text),
    },
    google: {
      name: '구글 지도',
      hosts: ['maps.app.goo.gl','maps.google.com','goo.gl','google.com','www.google.com','google.co.kr','www.google.co.kr'],
      search: text => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(text),
    },
  };

  function mapLink(text) {
    if (typeof text !== 'string' || !/^https:\/\//i.test(text) || /\s/.test(text) || text.length > 850) return null;
    try {
      const url = new URL(text);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
      const provider = Object.keys(providers).find(key => providers[key].hosts.includes(url.hostname));
      if (!provider || url.pathname === '/') return null;
      if (['goo.gl','google.com','www.google.com','google.co.kr','www.google.co.kr'].includes(url.hostname)
        && !/^\/maps(?:\/|$)/.test(url.pathname)) return null;
      return url.href.length <= 850 ? {url:url.href,provider} : null;
    } catch { return null; }
  }

  function fromSharedText(text) {
    if (typeof text !== 'string') return null;
    const direct = mapLink(text.trim());
    if (direct) return {...direct,name:'',address:'',search:false};
    for (const match of text.matchAll(/https:\/\/[^\s<>"']+/gi)) {
      const link = mapLink(match[0].replace(/[.,;，。]+$/u,''));
      if (!link) continue;
      const lines = text.slice(0,match.index).trim().replace(/^\s*\[(?:네이버\s*지도|카카오맵|구글\s*지도)\]\s*/i,'')
        .split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
      const singleAddress = lines.length === 1 && /(?:로|길|번길)\s*\d/.test(lines[0]);
      const name = (singleAddress ? '' : lines[0] || '').slice(0,100);
      const address = (singleAddress ? lines[0] : lines[1] || '').slice(0,140);
      return {...link,name,address,search:false};
    }
    return null;
  }

  async function search(query,signal) {
    const url = new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q',query);
    url.searchParams.set('limit','8');
    const response = await fetch(url,{ signal, credentials:'omit', referrerPolicy:'no-referrer' });
    if (!response.ok) throw new Error('Place search unavailable');
    const {features} = await response.json();
    return (features || []).flatMap(feature => {
      const p = feature.properties || {};
      const [lng,lat] = feature.geometry?.coordinates || [];
      if (!p.name || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat)>90 || Math.abs(lng)>180) return [];
      const name = String(p.name).slice(0,100);
      const address = [...new Set([p.state,p.city,p.district,[p.street,p.housenumber].filter(Boolean).join(' '),p.country].filter(Boolean))]
        .join(' ').slice(0,140);
      const coordinates = lat.toFixed(6) + ',' + lng.toFixed(6);
      return [{name,address,url:providers.google.search(coordinates),search:false}];
    });
  }

  function fromMessage(body) {
    if (body.startsWith(prefix)) {
      try {
        const data = JSON.parse(body.slice(prefix.length));
        const link = mapLink(data.url);
        if (link && typeof data.name === 'string' && data.name.trim() && data.name.length <= 100
          && typeof data.address === 'string' && data.address.length <= 140) {
          return {...link,name:data.name,address:data.address,search:data.search === true};
        }
      } catch {}
    }
    const link = fromSharedText(body);
    return link && {...link,name:link.name || providers[link.provider].name + ' 장소'};
  }

  function encodePlace({url,name,address,search}) {
    if (!mapLink(url)) return null;
    const message = prefix + JSON.stringify({url,name,address,search});
    return message.length <= 1000 ? message : null;
  }

  window.travelPlaces = {providers,mapLink,fromSharedText,fromMessage,encodePlace,search};
})();
