"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMeta = void 0;
const getMeta = async ({ link, providerContext, }) => {
    var _a;
    try {
        const response = await providerContext.axios.get(link, {
            timeout: 15000,
            headers: providerContext.commonHeaders,
        });
        const data = (_a = response === null || response === void 0 ? void 0 : response.data) === null || _a === void 0 ? void 0 : _a.meta;
        if (!data) {
            throw new Error('Cinemeta returned no metadata');
        }
        const type = String(data.type || 'movie').toLowerCase();
        const title = String(data.name || '');
        const imdbId = String(data.imdb_id || data.id || '');
        const tmdbId = String(data.moviedb_id || '');
        const links = [];
        if (type === 'series') {
            const seasons = new Map();
            const videos = Array.isArray(data.videos) ? data.videos : [];
            videos.forEach((video) => {
                var _a, _b, _c, _d, _e, _f;
                const seasonNumber = Number((video === null || video === void 0 ? void 0 : video.season) || ((_c = (_b = (_a = video === null || video === void 0 ? void 0 : video.id) === null || _a === void 0 ? void 0 : _a.split) === null || _b === void 0 ? void 0 : _b.call(_a, ':')) === null || _c === void 0 ? void 0 : _c[1]));
                const episodeNumber = Number((video === null || video === void 0 ? void 0 : video.episode) || ((_f = (_e = (_d = video === null || video === void 0 ? void 0 : video.id) === null || _d === void 0 ? void 0 : _d.split) === null || _e === void 0 ? void 0 : _e.call(_d, ':')) === null || _f === void 0 ? void 0 : _f[2]));
                if (!seasonNumber || !episodeNumber || seasonNumber <= 0) {
                    return;
                }
                const episodes = seasons.get(seasonNumber) || [];
                episodes.push({
                    title: String((video === null || video === void 0 ? void 0 : video.title) || `Episode ${episodeNumber}`),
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
                    var _a, _b;
                    const leftEpisode = Number(((_a = left.title.match(/\d+/)) === null || _a === void 0 ? void 0 : _a[0]) || 0);
                    const rightEpisode = Number(((_b = right.title.match(/\d+/)) === null || _b === void 0 ? void 0 : _b[0]) || 0);
                    return leftEpisode - rightEpisode;
                });
                links.push({
                    title: `Season ${seasonNumber}`,
                    directLinks,
                });
            });
        }
        else {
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
    }
    catch (error) {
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
exports.getMeta = getMeta;
