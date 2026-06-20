import type {ProviderContext, Stream, TextTracks} from '../types';

const isHttpUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\//i.test(value.trim());

const inferStreamType = (url: string, format?: string) => {
  const normalizedFormat = String(format || '').toLowerCase();
  const normalizedUrl = url.toLowerCase().split('?')[0];

  if (normalizedFormat.includes('hls') || normalizedUrl.endsWith('.m3u8')) {
    return 'm3u8';
  }
  if (normalizedFormat.includes('dash') || normalizedUrl.endsWith('.mpd')) {
    return 'mpd';
  }
  if (normalizedUrl.endsWith('.ism') || normalizedUrl.includes('/manifest')) {
    return 'ism';
  }
  return 'mp4';
};

const normalizeQuality = (value: unknown) => {
  const match = String(value || '').match(/(\d{3,4})/);
  return match?.[1];
};

const dedupeStreams = (streams: Stream[]) => {
  const seen = new Set<string>();
  return streams.filter(stream => {
    const link = String(stream?.link || '').trim();
    if (!isHttpUrl(link) || seen.has(link)) {
      return false;
    }
    seen.add(link);
    stream.link = link;
    return true;
  });
};

export const getStream = async ({
  link: id,
  type,
  providerContext,
}: {
  link: string;
  type: string;
  providerContext: ProviderContext;
}): Promise<Stream[]> => {
  const streams: Stream[] = [];
  const payload = (() => {
    try {
      return JSON.parse(id);
    } catch {
      return {tmdbId: id};
    }
  })();

  const tmdbId: string | number =
    payload.tmdbId ?? payload.id ?? payload.tmdId ?? '';
  const imdbId: string = payload.imdbId ?? '';
  const season: string = String(payload.season ?? '');
  const episode: string = String(payload.episode ?? '');
  const effectiveType: string = String(payload.type ?? type ?? 'movie').toLowerCase();

  // Each resolver is isolated. One failing source must never prevent the
  // remaining source resolvers from returning playable URLs.
  await Promise.allSettled([
    getWebstreamerStream(
      String(imdbId),
      episode,
      season,
      effectiveType,
      streams,
      providerContext,
    ),
    getRiveStream(
      String(tmdbId),
      episode,
      season,
      effectiveType,
      streams,
      providerContext,
    ),
  ]);

  return dedupeStreams(streams);
};

export async function getWebstreamerStream(
  imdbId: string,
  episode: string,
  season: string,
  type: string,
  streams: Stream[],
  providerContext: ProviderContext,
) {
  if (!imdbId || imdbId === 'undefined' || imdbId === 'null') {
    return;
  }

  const requestPayload = JSON.stringify({
    multi: 'on',
    al: 'on',
    de: 'on',
    es: 'on',
    fr: 'on',
    hi: 'on',
    it: 'on',
    mx: 'on',
    mediaFlowProxyUrl: '',
    mediaFlowProxyPassword: '',
  });
  const suffix = type === 'series' ? `:${season}:${episode}` : '';
  const rawUrl = `https://webstreamr.hayd.uk/${requestPayload}/stream/${type}/${imdbId}${suffix}.json`;

  try {
    const response = await providerContext.axios.get(encodeURI(rawUrl), {
      timeout: 18000,
      headers: providerContext.commonHeaders,
    });

    const sources = Array.isArray(response?.data?.streams)
      ? response.data.streams
      : [];

    sources.forEach((source: any, index: number) => {
      const link = String(source?.url || source?.file || '').trim();
      if (!isHttpUrl(link)) {
        return;
      }

      const name = String(source?.name || source?.title || `WebStreamer ${index + 1}`);
      streams.push({
        server: name,
        link,
        type: inferStreamType(link, source?.format),
        quality: normalizeQuality(source?.quality || name) as Stream['quality'],
        headers: {
          ...providerContext.commonHeaders,
          Referer: 'https://webstreamr.hayd.uk/',
        },
      });
    });
  } catch (error) {
    console.warn('autoEmbed/webstreamr failed:', String(error));
  }
}

export async function getRiveStream(
  tmdbId: string,
  episode: string,
  season: string,
  type: string,
  streams: Stream[],
  providerContext: ProviderContext,
) {
  if (!tmdbId || tmdbId === 'undefined' || tmdbId === 'null') {
    return;
  }

  const servers = [
    'flowcast',
    'asiacloud',
    'humpy',
    'primevids',
    'shadow',
    'hindicast',
    'animez',
    'aqua',
    'yggdrasil',
    'putafilme',
    'ophim',
  ];

  let baseUrl = '';
  try {
    baseUrl = await providerContext.getBaseUrl('rive');
  } catch (error) {
    console.warn('autoEmbed/rive base URL failed:', String(error));
    return;
  }

  if (!isHttpUrl(baseUrl)) {
    return;
  }

  const secret = generateSecretKey(tmdbId);
  const route =
    type === 'series'
      ? `/api/backendfetch?requestID=tvVideoProvider&id=${encodeURIComponent(
          tmdbId,
        )}&season=${encodeURIComponent(season)}&episode=${encodeURIComponent(
          episode,
        )}&secretKey=${encodeURIComponent(secret)}&service=`
      : `/api/backendfetch?requestID=movieVideoProvider&id=${encodeURIComponent(
          tmdbId,
        )}&secretKey=${encodeURIComponent(secret)}&service=`;

  const proxyUrl = (globalThis as any)?.process?.env?.CORS_PRXY || '';
  const cors = proxyUrl ? `${proxyUrl}?url=` : '';
  const requestBase = cors
    ? `${cors}${encodeURIComponent(baseUrl + route)}`
    : baseUrl + route;

  await Promise.allSettled(
    servers.map(async server => {
      try {
        const response = await providerContext.axios.get(requestBase + server, {
          timeout: 10000,
          headers: providerContext.commonHeaders,
        });
        const data = response?.data?.data || response?.data || {};
        const subtitles: TextTracks = [];
        const captions = Array.isArray(data?.captions) ? data.captions : [];

        captions.forEach((caption: any) => {
          const uri = String(caption?.file || caption?.url || '').trim();
          if (!isHttpUrl(uri)) {
            return;
          }
          subtitles.push({
            language: String(caption?.label || caption?.lang || 'Und').slice(0, 8),
            uri,
            title: String(caption?.label || caption?.lang || 'Subtitle'),
            type: (uri.toLowerCase().split('?')[0].endsWith('.vtt')
              ? 'text/vtt'
              : 'application/x-subrip') as any,
          });
        });

        const sources = Array.isArray(data?.sources) ? data.sources : [];
        sources.forEach((source: any, index: number) => {
          const link = String(source?.url || source?.file || '').trim();
          if (!isHttpUrl(link)) {
            return;
          }
          streams.push({
            server: String(
              source?.source || source?.server || `${server} ${index + 1}`,
            ),
            link,
            type: inferStreamType(link, source?.format),
            quality: normalizeQuality(source?.quality) as Stream['quality'],
            subtitles,
            headers: {
              ...providerContext.commonHeaders,
              Referer: baseUrl,
              Origin: new URL(baseUrl).origin,
            },
          });
        });
      } catch (error) {
        console.warn(`autoEmbed/rive ${server} failed:`, String(error));
      }
    }),
  );
}

function generateSecretKey(id: number | string) {
  const c = [
    '4Z7lUo','gwIVSMD','PLmz2elE2v','Z4OFV0','SZ6RZq6Zc','zhJEFYxrz8','FOm7b0','axHS3q4KDq','o9zuXQ','4Aebt','wgjjWwKKx','rY4VIxqSN','kfjbnSo','2DyrFA1M','YUixDM9B','JQvgEj0','mcuFx6JIek','eoTKe26gL','qaI9EVO1rB','0xl33btZL','1fszuAU','a7jnHzst6P','wQuJkX','cBNhTJlEOf','KNcFWhDvgT','XipDGjST','PCZJlbHoyt','2AYnMZkqd','HIpJh','KH0C3iztrG','W81hjts92','rJhAT','NON7LKoMQ','NMdY3nsKzI','t4En5v','Qq5cOQ9H','Y9nwrp','VX5FYVfsf','cE5SJG','x1vj1','HegbLe','zJ3nmt4OA','gt7rxW57dq','clIE9b','jyJ9g','B5jXjMCSx','cOzZBZTV','FTXGy','Dfh1q1','ny9jqZ2POI','X2NnMn','MBtoyD','qz4Ilys7wB','68lbOMye','3YUJnmxp','1fv5Imona','PlfvvXD7mA','ZarKfHCaPR','owORnX','dQP1YU','dVdkx','qgiK0E','cx9wQ','5F9bGa','7UjkKrp','Yvhrj','wYXez5Dg3','pG4GMU','MwMAu','rFRD5wlM',
  ];

  if (id === undefined) {
    return 'rive';
  }

  try {
    let t: string;
    let n: number;
    const r = String(id);

    if (isNaN(Number(id))) {
      const sum = r.split('').reduce((e, ch) => e + ch.charCodeAt(0), 0);
      t = c[sum % c.length] || btoa(r);
      n = Math.floor((sum % r.length) / 2);
    } else {
      const num = Number(id);
      t = c[num % c.length] || btoa(r);
      n = Math.floor((num % r.length) / 2);
    }

    const i = r.slice(0, n) + t + r.slice(n);
    const innerHash = (e: string) => {
      e = String(e);
      let t = 0 >>> 0;
      for (let n = 0; n < e.length; n++) {
        const r = e.charCodeAt(n);
        const i =
          (((t = (r + (t << 6) + (t << 16) - t) >>> 0) << (n % 5)) |
            (t >>> (32 - (n % 5)))) >>>
          0;
        t = (t ^ (i ^ (((r << (n % 7)) | (r >>> (8 - (n % 7)))) >>> 0))) >>> 0;
        t = (t + ((t >>> 11) ^ (t << 3))) >>> 0;
      }
      t ^= t >>> 15;
      t = ((t & 65535) * 49842 + ((((t >>> 16) * 49842) & 65535) << 16)) >>> 0;
      t ^= t >>> 13;
      t = ((t & 65535) * 40503 + ((((t >>> 16) * 40503) & 65535) << 16)) >>> 0;
      t ^= t >>> 16;
      return t.toString(16).padStart(8, '0');
    };

    const outerHash = (e: string) => {
      const t = String(e);
      let n = (3735928559 ^ t.length) >>> 0;
      for (let idx = 0; idx < t.length; idx++) {
        let r = t.charCodeAt(idx);
        r ^= ((131 * idx + 89) ^ (r << (idx % 5))) & 255;
        n = (((n << 7) | (n >>> 25)) >>> 0) ^ r;
        const i = ((n & 65535) * 60205) >>> 0;
        const o = (((n >>> 16) * 60205) << 16) >>> 0;
        n = (i + o) >>> 0;
        n ^= n >>> 11;
      }
      n ^= n >>> 15;
      n = (((n & 65535) * 49842 + (((n >>> 16) * 49842) << 16)) >>> 0) >>> 0;
      n ^= n >>> 13;
      n = (((n & 65535) * 40503 + (((n >>> 16) * 40503) << 16)) >>> 0) >>> 0;
      n ^= n >>> 16;
      n = (((n & 65535) * 10196 + (((n >>> 16) * 10196) << 16)) >>> 0) >>> 0;
      n ^= n >>> 15;
      return n.toString(16).padStart(8, '0');
    };

    return btoa(outerHash(innerHash(i)));
  } catch {
    return 'topSecret';
  }
}
