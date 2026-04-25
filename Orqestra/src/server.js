const Fastify = require('fastify');
const authRoutes = require('./modules/auth/auth.routes');
const authPlugin = require('./plugins/auth');
const { PORT } = require('./config/env');

const app = Fastify();

app.register(authPlugin);
app.register(authRoutes, { prefix: '/auth' });

app.get('/protected', { preHandler: [app.authenticate] }, async (req, reply) => {
  return { message: "You are authenticated", user: req.user };
});

app.listen({ port: PORT }, (err) => {
  if (err) throw err;
  console.log(`Server running on port ${PORT}`);
});