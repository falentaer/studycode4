const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

const root = __dirname
const dataDir = process.env.DATA_DIR || path.join(root, 'data')
const secret = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'local-development-secret-change-before-deployment')
let queue = Promise.resolve()

const files = {
  users: path.join(dataDir, 'users.json'),
  exercises: path.join(dataDir, 'exercises.json'),
  entries: path.join(dataDir, 'entries.json')
}

const id = () => crypto.randomUUID()
const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex')
const safeUser = user => ({ id: user.id, login: user.login, role: user.role })
const tokenFor = user => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub: user.id, role: user.role, exp: Date.now() + 1000 * 60 * 60 * 12 })).toString('base64url')
  const body = `${header}.${payload}`
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url')
  return `${body}.${signature}`
}

const read = async key => JSON.parse(await fs.readFile(files[key], 'utf8'))
const write = async (key, value) => {
  const temp = `${files[key]}.${process.pid}.${crypto.randomUUID()}.tmp`
  await fs.writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
  await fs.rename(temp, files[key])
}
const transaction = action => {
  const result = queue.then(action)
  queue = result.catch(() => {})
  return result
}
const respond = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}
const fail = (res, status, message) => respond(res, status, { error: message })
const bodyOf = req => new Promise((resolve, reject) => {
  let raw = ''
  req.on('data', chunk => raw += chunk)
  req.on('end', () => {
    try { resolve(raw ? JSON.parse(raw) : {}) } catch { reject(new Error('Некорректный JSON')) }
  })
  req.on('error', reject)
})
const authorizedUser = async req => {
  const match = (req.headers.authorization || '').match(/^Bearer (.+)$/)
  if (!match) return null
  const parts = match[1].split('.')
  if (parts.length !== 3) return null
  const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest()
  let actual
  try { actual = Buffer.from(parts[2], 'base64url') } catch { return null }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (payload.exp < Date.now()) return null
    const users = await read('users')
    return users.find(user => user.id === payload.sub && user.role === payload.role) || null
  } catch { return null }
}
const periodStart = period => {
  const date = new Date()
  if (period === 'week') date.setDate(date.getDate() - 6)
  else if (period === 'month') date.setDate(date.getDate() - 29)
  else return null
  return date.toISOString().slice(0, 10)
}
const filteredEntries = (entries, period, exerciseId) => {
  const start = periodStart(period)
  const today = new Date().toISOString().slice(0, 10)
  return entries.filter(entry => (!start || entry.date >= start) && entry.date <= today && (!exerciseId || entry.exerciseId === exerciseId))
}

async function initialize() {
  if (!secret) throw new Error('В production необходимо задать JWT_SECRET')
  await fs.mkdir(dataDir, { recursive: true })
  try { await fs.access(files.users) } catch {
    const adminLogin = process.env.INITIAL_ADMIN_LOGIN || 'admin'
    const adminPassword = process.env.INITIAL_ADMIN_PASSWORD
    if (!adminPassword || adminPassword.length < 12) throw new Error('При первом запуске задайте INITIAL_ADMIN_PASSWORD длиной не менее 12 символов')
    const adminSalt = crypto.randomBytes(16).toString('hex')
    await write('users', [
      { id: id(), login: adminLogin, role: 'admin', salt: adminSalt, passwordHash: hashPassword(adminPassword, adminSalt) }
    ])
  }
  try { await fs.access(files.exercises) } catch {
    const samples = [
      { id: id(), name: 'Жим лёжа', group: 'Грудь', description: 'Базовое упражнение со штангой для грудных мышц.', technique: 'Опустите гриф к середине груди и выжмите вверх, сохраняя устойчивое положение лопаток.' },
      { id: id(), name: 'Приседания со штангой', group: 'Ноги', description: 'Силовое упражнение для ног и ягодиц.', technique: 'Отведите таз назад, опуститесь до комфортной глубины и поднимитесь, удерживая спину ровно.' },
      { id: id(), name: 'Тяга верхнего блока', group: 'Спина', description: 'Упражнение для широчайших мышц спины.', technique: 'Тяните рукоять к верхней части груди, сводя лопатки и не раскачивая корпус.' },
      { id: id(), name: 'Жим гантелей сидя', group: 'Плечи', description: 'Упражнение для плечевого пояса.', technique: 'Выжмите гантели над головой и опустите до уровня плеч без резких движений.' }
    ]
    await write('exercises', samples)
  }
  try { await fs.access(files.entries) } catch { await write('entries', []) }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  const route = url.pathname
  if (route === '/api/health' && req.method === 'GET') return respond(res, 200, { ok: true })
  if (route === '/api/login' && req.method === 'POST') {
    const body = await bodyOf(req)
    const users = await read('users')
    const user = users.find(item => item.login === String(body.login || '').trim())
    if (!user || hashPassword(String(body.password || ''), user.salt) !== user.passwordHash) return fail(res, 401, 'Неверный логин или пароль')
    return respond(res, 200, { token: tokenFor(user), user: safeUser(user) })
  }

  const user = await authorizedUser(req)
  if (!user) return fail(res, 401, 'Войдите в систему')
  if (route === '/api/me' && req.method === 'GET') return respond(res, 200, { user: safeUser(user) })

  if (route === '/api/exercises' && req.method === 'GET') {
    const exercises = await read('exercises')
    return respond(res, 200, exercises)
  }
  if (route === '/api/exercises' && req.method === 'POST') {
    if (user.role !== 'admin') return fail(res, 403, 'Управлять каталогом может только администратор')
    const body = await bodyOf(req)
    const fields = ['name', 'group', 'description', 'technique']
    if (fields.some(field => !String(body[field] || '').trim())) return fail(res, 400, 'Заполните название, группу мышц, описание и технику')
    return transaction(async () => {
      const exercises = await read('exercises')
      const exercise = { id: id(), ...Object.fromEntries(fields.map(field => [field, String(body[field]).trim()])) }
      exercises.push(exercise)
      await write('exercises', exercises)
      return respond(res, 201, exercise)
    })
  }
  const exerciseMatch = route.match(/^\/api\/exercises\/([^/]+)$/)
  if (exerciseMatch && req.method === 'PATCH') {
    if (user.role !== 'admin') return fail(res, 403, 'Управлять каталогом может только администратор')
    const body = await bodyOf(req)
    const fields = ['name', 'group', 'description', 'technique']
    if (fields.some(field => !String(body[field] || '').trim())) return fail(res, 400, 'Заполните все поля упражнения')
    return transaction(async () => {
      const exercises = await read('exercises')
      const index = exercises.findIndex(item => item.id === exerciseMatch[1])
      if (index < 0) return fail(res, 404, 'Упражнение не найдено')
      exercises[index] = { id: exerciseMatch[1], ...Object.fromEntries(fields.map(field => [field, String(body[field]).trim()])) }
      await write('exercises', exercises)
      return respond(res, 200, exercises[index])
    })
  }
  if (exerciseMatch && req.method === 'DELETE') {
    if (user.role !== 'admin') return fail(res, 403, 'Управлять каталогом может только администратор')
    return transaction(async () => {
      const [exercises, entries] = await Promise.all([read('exercises'), read('entries')])
      if (entries.some(entry => entry.exerciseId === exerciseMatch[1])) return fail(res, 409, 'Нельзя удалить упражнение, которое уже есть в дневнике')
      const next = exercises.filter(item => item.id !== exerciseMatch[1])
      if (next.length === exercises.length) return fail(res, 404, 'Упражнение не найдено')
      await write('exercises', next)
      return respond(res, 200, { ok: true })
    })
  }

  if (route === '/api/entries' && req.method === 'GET') {
    const entries = (await read('entries')).filter(entry => entry.userId === user.id)
    const selected = filteredEntries(entries, url.searchParams.get('period') || 'all', url.searchParams.get('exerciseId'))
    return respond(res, 200, selected.sort((a, b) => b.date.localeCompare(a.date)).map(entry => ({ ...entry, exercise: null })))
  }
  if (route === '/api/entries' && req.method === 'POST') {
    const body = await bodyOf(req)
    const date = String(body.date || '')
    const sets = Number(body.sets)
    const reps = Number(body.reps)
    const weight = Number(body.weight)
    if (!body.exerciseId || !date || !Number.isInteger(sets) || !Number.isInteger(reps) || sets < 1 || reps < 1 || !Number.isFinite(weight) || weight <= 0) return fail(res, 400, 'Укажите упражнение и дату, а подходы, повторения и вес задайте положительными числами')
    const today = new Date().toISOString().slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return fail(res, 400, 'Дата тренировки не может быть позже сегодняшнего дня')
    return transaction(async () => {
      const [entries, exercises] = await Promise.all([read('entries'), read('exercises')])
      if (!exercises.some(item => item.id === body.exerciseId)) return fail(res, 400, 'Выбранное упражнение не найдено в каталоге')
      if (entries.some(entry => entry.userId === user.id && entry.exerciseId === body.exerciseId && entry.date === date)) return fail(res, 409, 'Для этого упражнения уже есть запись за выбранную дату')
      const entry = { id: id(), userId: user.id, exerciseId: body.exerciseId, date, sets, reps, weight, createdAt: new Date().toISOString() }
      entries.push(entry)
      await write('entries', entries)
      return respond(res, 201, entry)
    })
  }
  const entryMatch = route.match(/^\/api\/entries\/([^/]+)$/)
  if (entryMatch && req.method === 'DELETE') {
    return transaction(async () => {
      const entries = await read('entries')
      const next = entries.filter(entry => !(entry.id === entryMatch[1] && entry.userId === user.id))
      if (next.length === entries.length) return fail(res, 404, 'Запись не найдена')
      await write('entries', next)
      return respond(res, 200, { ok: true })
    })
  }

  if (route === '/api/progress' && req.method === 'GET') {
    const entries = (await read('entries')).filter(entry => entry.userId === user.id)
    const selected = filteredEntries(entries, url.searchParams.get('period') || 'all', url.searchParams.get('exerciseId'))
    if (!selected.length) return respond(res, 200, { empty: true, points: [] })
    const exercises = await read('exercises')
    const points = Object.values(selected.reduce((result, entry) => {
      const point = result[entry.date] || (result[entry.date] = { date: entry.date, weight: 0, volume: 0, sessions: 1 })
      point.weight = Math.max(point.weight, entry.weight)
      point.volume += entry.weight * entry.reps * entry.sets
      return result
    }, {})).sort((a, b) => a.date.localeCompare(b.date)).map(point => ({ ...point, exercise: exercises.find(item => item.id === url.searchParams.get('exerciseId'))?.name || 'Все упражнения' }))
    return respond(res, 200, { empty: false, points })
  }
  return fail(res, 404, 'Страница не найдена')
}

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' }
const server = http.createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/api/')) return await handle(req, res)
    const requested = req.url.split('?')[0]
    const file = requested === '/' ? 'index.html' : path.basename(requested)
    const location = path.join(root, 'public', file)
    const content = await fs.readFile(location)
    res.writeHead(200, { 'content-type': mime[path.extname(location)] || 'application/octet-stream' })
    res.end(content)
  } catch (error) {
    const status = error.message === 'Некорректный JSON' ? 400 : 500
    fail(res, status, status === 400 ? error.message : 'Не удалось выполнить запрос')
  }
})

initialize().then(() => {
  const port = Number(process.env.PORT || 3000)
  server.listen(port, () => process.stdout.write(`Приложение доступно: http://localhost:${port}\n`))
}).catch(error => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
})
