const { createUser, findUserByEmail } = require('../user/user.model');
const { hashPassword, comparePassword } = require('../../utils/hash');
const { signToken } = require('../../utils/jwt');

async function signup(email, password) {
  const existing = await findUserByEmail(email);
  if (existing) throw new Error('User already exists');

  const hash = await hashPassword(password);
  const user = await createUser(email, hash);

  const token = signToken({ id: user.id, email: user.email });

  return { user, token };
}

async function login(email, password) {
  const user = await findUserByEmail(email);
  if (!user) throw new Error('Invalid credentials');

  const valid = await comparePassword(password, user.password_hash);
  if (!valid) throw new Error('Invalid credentials');

  const token = signToken({ id: user.id, email: user.email });

  return { user, token };
}

module.exports = { signup, login };