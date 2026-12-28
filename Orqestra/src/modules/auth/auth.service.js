const { randomBytes } = require('node:crypto');
const { createUser, findUserByEmail } = require('../user/user.model');
const { hashPassword, comparePassword } = require('../../utils/hash');
const { signToken } = require('../../utils/jwt');
const { HttpError } = require('../../utils/httpErrors');

const missingUserHash = hashPassword(randomBytes(32).toString('hex'));

function authResult({ id, email, created_at }) {
  return { user: { id, email, created_at }, token: signToken({ id, email }) };
}

async function signup(email, password) {
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new HttpError(400, 'Password exceeds the 72-byte limit');
  }

  const hash = await hashPassword(password);
  const user = await createUser(email, hash);
  if (!user) throw new HttpError(409, 'User already exists');
  return authResult(user);
}

async function login(email, password) {
  const user = await findUserByEmail(email);
  const matches = await comparePassword(password, user?.password_hash ?? await missingUserHash);
  if (!user || !matches) {
    throw new HttpError(401, 'Invalid credentials');
  }
  return authResult(user);
}

module.exports = { signup, login };
