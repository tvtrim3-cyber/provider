import type {EpisodeLink, Info, Link, ProviderContext} from '../types';

export const getMeta = async ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> => {
  try {
    const response = await providerContext.axios.get(link, {
      timeout: 15000,
      headers: providerContext.commonHeaders,
    });
    const data = response?.data?.meta;
    if (!data) {
      throw new Error('Cinemeta returned no metadata');
    }

    const type = String(data.type || 'movie').toLowerCase();
    const title = String(data.name || '');
    const imdbId = String(data.imdb_id || data.id || '');
    const tmdbId = String(data.moviedb_id || '');
    const links: Link[] = [];

    if (type === 'series') {
      const seasons = new Map<number, EpisodeLink[]>();
      const videos = Array.isArray(data.videos) ? data.videos : [];

      videos.forEach((video: any) => {
        const seasonNumber = Number(video?.season || video?.id?.split?.(':')?.[1]);
        const episodeNumber = Number(video?.episode || video?.id?.split?.(':')?.[2]);
        if (!seasonNumber || !episodeNumber || seasonNumber <= 0) {
          return;
        }

        const episodes = seasons.get(seasonNumber) || [];
        episodes.push({
          title: String(video?.title || `Episode ${episodeNumber}`),
          link: JSON.stringify({
            title,
            imdbId,
            tmdbId,
            season: String(seasonNumber),
            episode: String(episodeNumber),
            type: 'series',
            year: data.year,
          }),
        });
        seasons.set(seasonNumber, episodes);
      });

      Array.from(seasons.entries())
        .sort(([left], [right]) => left - right)
        .forEach(([seasonNumber, directLinks]) => {
          directLinks.sort((left, right) => {
            const leftEpisode = Number(left.title.match(/\d+/)?.[0] || 0);
            const rightEpisode = Number(right.title.match(/\d+/)?.[0] || 0);
            return leftEpisode - rightEpisode;
          });
          links.push({
            title: `Season ${seasonNumber}`,
            directLinks,
          });
        });
    } else {
      links.push({
        title: title || 'Movie',
        directLinks: [
          {
            title: 'Movie',
            link: JSON.stringify({
              title,
              imdbId,
              tmdbId,
              season: '',
              episode: '',
              type: 'movie',
              year: data.year,
            }),
          },
        ],
      });
    }

    return {
      title,
      synopsis: String(data.description || ''),
      image: String(data.background || data.poster || ''),
      imdbId,
      type,
      tags: Array.isArray(data.genres) ? data.genres : [],
      rating: String(data.imdbRating || ''),
      linkList: links,
    };
  } catch (error) {
    console.warn('autoEmbed metadata failed:', String(error));
    return {
      title: '',
      synopsis: '',
      image: '',
      imdbId: '',
      type: 'movie',
      linkList: [],
    };
  }
};
