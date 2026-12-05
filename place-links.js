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
    const link = mapLink(body.trim());
    return link && {...link,name:providers[link.provider].name + ' 장소',address:'',search:false};
  }

  function encodePlace({url,name,address,search}) {
    if (!mapLink(url)) return null;
    const message = prefix + JSON.stringify({url,name,address,search});
    return message.length <= 1000 ? message : null;
  }

  window.travelPlaces = {providers,mapLink,fromMessage,encodePlace};
})();
