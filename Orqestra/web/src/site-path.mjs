export const siteOnly = import.meta.env.MODE === 'public-site';

export const sitePath = path => import.meta.env.BASE_URL + path.replace(/^\//, '');
