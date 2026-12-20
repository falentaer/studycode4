const app = document.querySelector('#app')
const tokenKey = 'training-journal-token'
const state = { token: localStorage.getItem(tokenKey), user: null, exercises: [], entries: [], page: 'overview', period: 'month', exerciseId: '' }

const today = () => new Date().toISOString().slice(0, 10)
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const prettyDate = value => new Date(`${value}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
const exerciseById = id => state.exercises.find(item => item.id === id)

async function api(url, options = {}) {
  const headers = { 'content-type': 'application/json', ...(state.token ? { authorization: `Bearer ${state.token}` } : {}), ...options.headers }
  const response = await fetch(url, { ...options, headers })
  const result = await response.json()
  if (!response.ok) {
    if (response.status === 401 && state.token) signOut()
    throw new Error(result.error || 'Не удалось выполнить запрос')
  }
  return result
}

function message(text, type = 'error') {
  const node = document.querySelector('#notice')
  if (!node) return
  node.className = `notice ${type}`
  node.textContent = text
  node.hidden = false
  window.clearTimeout(message.timer)
  message.timer = window.setTimeout(() => { node.hidden = true }, 4500)
}

function renderLogin() {
  app.innerHTML = `<section class="login-page"><div class="login-card"><div class="brand-mark">✳</div><p class="eyebrow">ДНЕВНИК АКТИВНОСТИ</p><h1>Тренируйся<br>с пониманием</h1><p class="login-copy">Собирай тренировки в одном месте и замечай свой прогресс.</p><form id="login-form" class="form-stack"><label>Логин<input name="login" autocomplete="username" required placeholder="Введите логин"></label><label>Пароль<input name="password" type="password" autocomplete="current-password" required placeholder="Введите пароль"></label><button class="button primary wide">Войти в дневник <span>→</span></button><p class="form-error" id="login-error"></p></form><div class="demo-logins"><span>Для знакомства</span><span>Пользователь: <b>user / user123</b></span><span>Администратор: <b>admin / admin123</b></span></div></div><div class="login-aside"><div class="sun-orbit"><span>+</span><span>×</span><span>·</span><strong>ТВОЙ<br>РИТМ</strong></div><p>Маленькие шаги<br>становятся большой силой.</p></div></section>`
  document.querySelector('#login-form').addEventListener('submit', async event => {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget))
    const button = event.currentTarget.querySelector('button')
    button.disabled = true
    try {
      const result = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) }).then(response => response.json().then(data => ({ response, data })))
      if (!result.response.ok) throw new Error(result.data.error)
      state.token = result.data.token
      state.user = result.data.user
      localStorage.setItem(tokenKey, state.token)
      await loadData()
      render()
    } catch (error) {
      document.querySelector('#login-error').textContent = error.message
      button.disabled = false
    }
  })
}

function sidebar() {
  const items = [['overview', 'Обзор', '◉'], ['diary', 'Дневник', '▤'], ['progress', 'Прогресс', '↗'], ['catalog', 'Упражнения', '⌘']]
  return `<aside class="sidebar"><a class="wordmark" href="#"><span class="brand-mark small">✳</span><span>FORMA<small>ТВОЙ ТРЕНИРОВОЧНЫЙ ДНЕВНИК</small></span></a><p class="nav-caption">РАБОЧЕЕ ПРОСТРАНСТВО</p><nav>${items.map(([key, title, icon]) => `<button class="nav-link ${state.page === key ? 'active' : ''}" data-page="${key}"><span class="nav-icon">${icon}</span>${title}${key === 'diary' ? '<span class="nav-arrow">›</span>' : ''}</button>`).join('')}</nav><div class="sidebar-bottom"><div class="tip-card"><span class="tip-icon">✦</span><div><b>Будь последовательным</b><p>Каждая тренировка — вклад в тебя будущего.</p></div></div><div class="profile"><span class="avatar">${state.user.role === 'admin' ? 'А' : 'Д'}</span><div><b>${escapeHtml(state.user.login)}</b><span>${state.user.role === 'admin' ? 'Администратор' : 'Спортсмен'}</span></div><button class="logout" id="logout" title="Выйти">↗</button></div></div></aside>`
}

function header(title, subtitle) {
  return `<header class="topbar"><div><p class="eyebrow">МОЁ ПРОСТРАНСТВО</p><h1>${title}</h1><p class="subtitle">${subtitle}</p></div><div class="today-chip"><span class="live-dot"></span><span>${new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}</span><span class="top-avatar">${escapeHtml(state.user.login[0].toUpperCase())}</span></div></header>`
}

function stats() {
  const entries = state.entries.filter(entry => {
    const start = state.period === 'week' ? new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10) : state.period === 'month' ? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10) : ''
    return (!start || entry.date >= start) && (!state.exerciseId || entry.exerciseId === state.exerciseId)
  })
  const days = new Set(entries.map(entry => entry.date))
  const volume = entries.reduce((sum, entry) => sum + entry.sets * entry.reps * entry.weight, 0)
  const best = entries.reduce((max, entry) => Math.max(max, entry.weight), 0)
  return `<section class="stat-grid"><article class="stat-card"><div class="stat-top"><span>Тренировок</span><span class="stat-icon mint">◷</span></div><strong>${days.size}</strong><p>дней с активностью</p><span class="stat-foot">За выбранный период</span></article><article class="stat-card"><div class="stat-top"><span>Общий объём</span><span class="stat-icon peach">↗</span></div><strong>${Math.round(volume).toLocaleString('ru-RU')} <small>кг</small></strong><p>подходы × повторы × вес</p><span class="stat-foot">За выбранный период</span></article><article class="stat-card"><div class="stat-top"><span>Лучший вес</span><span class="stat-icon lilac">✦</span></div><strong>${best} <small>кг</small></strong><p>в одной записи дневника</p><span class="stat-foot">Продолжай в своём темпе</span></article></section>`
}

function periodControl() {
  return `<div class="segmented" aria-label="Период">${[['week', 'Неделя'], ['month', 'Месяц'], ['all', 'Всё время']].map(([value, label]) => `<button class="period-button ${state.period === value ? 'selected' : ''}" data-period="${value}">${label}</button>`).join('')}</div>`
}

function chart(points, key, color, suffix = '') {
  const width = 720
  const height = 220
  const pad = { top: 20, right: 24, bottom: 34, left: 40 }
  const values = points.map(item => Number(item[key]))
  const max = Math.max(...values, 1)
  const min = Math.min(0, ...values)
  const range = max - min || 1
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  const coords = values.map((value, index) => ({ x: pad.left + (points.length === 1 ? innerW / 2 : index * innerW / (points.length - 1)), y: pad.top + innerH - ((value - min) / range) * innerH, value }))
  const line = coords.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
  const area = `${line} L ${coords.at(-1).x} ${height - pad.bottom} L ${coords[0].x} ${height - pad.bottom} Z`
  const labels = points.map((point, index) => index === 0 || index === points.length - 1 || index % Math.ceil(points.length / 4) === 0 ? `<text x="${coords[index].x}" y="${height - 8}" text-anchor="middle">${prettyDate(point.date).replace(/\s*г\./, '')}</text>` : '').join('')
  return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img"><defs><linearGradient id="fill-${key}" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".2"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>${[0, 1, 2, 3].map(step => `<line x1="${pad.left}" x2="${width - pad.right}" y1="${pad.top + innerH * step / 3}" y2="${pad.top + innerH * step / 3}" class="grid-line"/>`).join('')}<path d="${area}" fill="url(#fill-${key})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${coords.map(point => `<circle cx="${point.x}" cy="${point.y}" r="4" fill="white" stroke="${color}" stroke-width="3"><title>${point.value}${suffix}</title></circle>`).join('')}${labels}</svg>`
}

function chartCard(title, value, points, key, color, suffix = '') {
  const latest = points.at(-1)
  return `<article class="chart-card"><div class="chart-heading"><div><p class="eyebrow">ДИНАМИКА</p><h3>${title}</h3></div><div class="chart-value">${Math.round(latest[key]).toLocaleString('ru-RU')} <small>${value}</small></div></div>${chart(points, key, color, suffix)}</article>`
}

function overviewPage() {
  const recent = [...state.entries].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4)
  return `${header('Добро пожаловать, ' + escapeHtml(state.user.login) + '!', 'Твой прогресс — результат твоей последовательности.')}${periodControl()}${stats()}<section class="content-grid"><article class="panel main-chart"><div class="section-heading"><div><p class="eyebrow">ТВОЯ АКТИВНОСТЬ</p><h2>Прогресс в цифрах</h2></div><button class="text-button" data-page="progress">Все графики <span>→</span></button></div>${recent.length ? chartCard('Объём нагрузки', 'кг', progressPoints(), 'volume', '#366b57', ' кг') : emptyState('Пока нет записей', 'Добавь первую тренировку, чтобы увидеть прогресс.')}</article><article class="panel recent-panel"><div class="section-heading"><div><p class="eyebrow">ПОСЛЕДНИЕ ЗАПИСИ</p><h2>Дневник</h2></div><button class="round-button" data-page="diary">→</button></div>${recent.length ? `<div class="recent-list">${recent.map(entryRow).join('')}</div>` : `<div class="small-empty">Твои записи появятся здесь.</div>`}<button class="button soft wide" data-page="diary">Открыть дневник</button></article></section><section class="panel quick-add"><div class="quick-copy"><span class="quick-star">✳</span><div><p class="eyebrow">ЗАПИСЫВАЙ РЕЗУЛЬТАТЫ</p><h2>Тренировка уже позади?</h2><p>Добавь её в дневник, пока детали свежи.</p></div></div><button class="button primary" data-page="diary">Добавить запись <span>→</span></button></section>`
}

function progressPoints() {
  const start = state.period === 'week' ? new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10) : state.period === 'month' ? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10) : ''
  return state.entries.filter(entry => (!start || entry.date >= start) && (!state.exerciseId || entry.exerciseId === state.exerciseId)).reduce((acc, entry) => {
    const point = acc.find(item => item.date === entry.date) || (acc[acc.push({ date: entry.date, weight: 0, volume: 0 }) - 1])
    point.weight = Math.max(point.weight, entry.weight)
    point.volume += entry.weight * entry.reps * entry.sets
    return acc
  }, []).sort((a, b) => a.date.localeCompare(b.date))
}

function exerciseSelect() {
  return `<label class="filter-label">Упражнение<select id="exercise-filter"><option value="">Все упражнения</option>${state.exercises.map(item => `<option value="${item.id}" ${item.id === state.exerciseId ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>`
}

function progressPage() {
  const points = progressPoints()
  const trainingDays = new Set(points.map(point => point.date)).size
  return `${header('Прогресс', 'Смотри, как меняются твои тренировки.') }<div class="filter-row">${exerciseSelect()}${periodControl()}</div>${points.length ? `<section class="stat-grid compact-stats"><article class="stat-card"><div class="stat-top"><span>Тренировок за период</span><span class="stat-icon mint">◷</span></div><strong>${trainingDays}</strong><p>отдельных дней</p></article><article class="stat-card"><div class="stat-top"><span>Общий объём</span><span class="stat-icon peach">↗</span></div><strong>${Math.round(points.reduce((sum, point) => sum + point.volume, 0)).toLocaleString('ru-RU')} <small>кг</small></strong><p>все рабочие подходы</p></article><article class="stat-card"><div class="stat-top"><span>Максимальный вес</span><span class="stat-icon lilac">✦</span></div><strong>${Math.max(...points.map(point => point.weight))} <small>кг</small></strong><p>за выбранный период</p></article></section><section class="chart-grid">${chartCard('Рабочий вес', 'кг', points, 'weight', '#9261db', ' кг')}${chartCard('Объём нагрузки', 'кг', points, 'volume', '#366b57', ' кг')}</section><article class="panel frequency-panel"><div class="section-heading"><div><p class="eyebrow">РЕГУЛЯРНОСТЬ</p><h2>Дни тренировок</h2></div><span class="frequency-total">${trainingDays} <small>дн.</small></span></div><div class="day-dots">${points.map(point => `<span title="${prettyDate(point.date)}"></span>`).join('')}</div><p class="muted">Каждая отметка показывает день, когда у тебя была тренировка.</p></article>` : `<section class="panel empty-panel"><div class="empty-illustration">◌</div><h2>За этот период записей нет</h2><p>Выбери другой период или добавь тренировку в дневник.</p><button class="button primary" data-page="diary">Перейти в дневник</button></section>`}`
}

function entryRow(entry, withActions = false) {
  const exercise = exerciseById(entry.exerciseId)
  return `<div class="entry-row"><span class="exercise-dot">${escapeHtml((exercise?.name || 'У')[0])}</span><div class="entry-info"><b>${escapeHtml(exercise?.name || 'Упражнение удалено')}</b><span>${prettyDate(entry.date)} · ${entry.sets} × ${entry.reps}</span></div><div class="entry-weight"><b>${entry.weight} кг</b><span>${(entry.sets * entry.reps * entry.weight).toLocaleString('ru-RU')} кг объём</span></div>${withActions ? `<button class="delete-entry" data-delete-entry="${entry.id}" title="Удалить запись">×</button>` : ''}</div>`
}

function diaryPage() {
  const filtered = state.entries.filter(entry => !state.exerciseId || entry.exerciseId === state.exerciseId).sort((a, b) => b.date.localeCompare(a.date))
  return `${header('Дневник тренировок', 'Записи помогают увидеть путь, который ты уже прошёл.') }<section class="panel form-panel"><div class="section-heading"><div><p class="eyebrow">НОВАЯ ТРЕНИРОВКА</p><h2>Добавить запись</h2></div><span class="form-badge">✦ Пара минут — и готово</span></div><form id="entry-form" class="entry-form"><label>Упражнение<select name="exerciseId" required><option value="">Выбрать упражнение</option>${state.exercises.map(item => `<option value="${item.id}">${escapeHtml(item.name)} · ${escapeHtml(item.group)}</option>`).join('')}</select></label><label>Дата<input type="date" name="date" max="${today()}" value="${today()}" required></label><label>Подходы<input type="number" name="sets" min="1" step="1" placeholder="3" required></label><label>Повторения<input type="number" name="reps" min="1" step="1" placeholder="10" required></label><label>Рабочий вес, кг<input type="number" name="weight" min="0.1" step="0.1" placeholder="40" required></label><button class="button primary add-entry">Сохранить запись <span>→</span></button></form></section><section class="panel diary-list-panel"><div class="section-heading"><div><p class="eyebrow">ИСТОРИЯ</p><h2>Все тренировки <span class="count-badge">${filtered.length}</span></h2></div><div class="diary-filters">${exerciseSelect()}${periodControl()}</div></div>${filtered.length ? `<div class="entry-list">${filtered.filter(entry => !state.period || state.period === 'all' || (state.period === 'week' ? entry.date >= new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10) : entry.date >= new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10))).map(entry => entryRow(entry, true)).join('')}</div>` : `<div class="small-empty">В выбранном периоде тренировок пока нет.</div>`}</section>`
}

function catalogPage() {
  const groups = ['Все группы', ...new Set(state.exercises.map(item => item.group))]
  const selectedGroup = state.catalogGroup || 'Все группы'
  const items = state.exercises.filter(item => selectedGroup === 'Все группы' || item.group === selectedGroup)
  return `${header('Каталог упражнений', 'Выбирай движения и тренируйся с хорошей техникой.') }<div class="catalog-toolbar"><div class="group-pills">${groups.map(group => `<button data-group="${escapeHtml(group)}" class="group-pill ${group === selectedGroup ? 'selected' : ''}">${escapeHtml(group)}</button>`).join('')}</div>${state.user.role === 'admin' ? '<button class="button primary" id="new-exercise">＋ Добавить упражнение</button>' : ''}</div>${items.length ? `<section class="exercise-grid">${items.map(item => `<article class="exercise-card"><div class="exercise-card-top"><span class="muscle-tag">${escapeHtml(item.group)}</span>${state.user.role === 'admin' ? `<div class="exercise-actions"><button title="Редактировать" data-edit-exercise="${item.id}">✎</button><button title="Удалить" data-delete-exercise="${item.id}">×</button></div>` : '<span class="exercise-number">FORM / 0' + (state.exercises.indexOf(item) + 1) + '</span>'}</div><h2>${escapeHtml(item.name)}</h2><p class="exercise-description">${escapeHtml(item.description)}</p><div class="technique"><span>ТЕХНИКА</span><p>${escapeHtml(item.technique)}</p></div><button class="record-link" data-record-exercise="${item.id}">Записать тренировку <span>↗</span></button></article>`).join('')}</section>` : `<section class="panel empty-panel"><h2>В этой группе пока нет упражнений</h2></section>`}`
}

function emptyState(title, text) {
  return `<div class="small-empty large"><span>◌</span><b>${title}</b><p>${text}</p></div>`
}

function exerciseModal(exercise) {
  const edit = Boolean(exercise)
  const modal = document.createElement('div')
  modal.className = 'modal-backdrop'
  modal.innerHTML = `<form class="modal-card" id="exercise-form"><button type="button" class="modal-close" aria-label="Закрыть">×</button><p class="eyebrow">${edit ? 'КАТАЛОГ' : 'НОВОЕ УПРАЖНЕНИЕ'}</p><h2>${edit ? 'Изменить упражнение' : 'Добавить упражнение'}</h2><label>Название<input name="name" required value="${escapeHtml(exercise?.name || '')}" placeholder="Например, тяга гантели"></label><label>Группа мышц<input name="group" required value="${escapeHtml(exercise?.group || '')}" placeholder="Например, спина"></label><label>Описание<textarea name="description" required rows="2">${escapeHtml(exercise?.description || '')}</textarea></label><label>Техника выполнения<textarea name="technique" required rows="3">${escapeHtml(exercise?.technique || '')}</textarea></label><p class="form-error" id="modal-error"></p><button class="button primary wide">${edit ? 'Сохранить изменения' : 'Добавить в каталог'}</button></form>`
  document.body.append(modal)
  const close = () => modal.remove()
  modal.querySelector('.modal-close').addEventListener('click', close)
  modal.addEventListener('click', event => { if (event.target === modal) close() })
  modal.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    try {
      await api(edit ? `/api/exercises/${exercise.id}` : '/api/exercises', { method: edit ? 'PATCH' : 'POST', body: JSON.stringify(data) })
      close()
      await loadData()
      render()
      message(edit ? 'Упражнение обновлено' : 'Упражнение добавлено', 'success')
    } catch (error) { modal.querySelector('#modal-error').textContent = error.message }
  })
}

function render() {
  if (!state.user) return renderLogin()
  const page = state.page === 'diary' ? diaryPage() : state.page === 'progress' ? progressPage() : state.page === 'catalog' ? catalogPage() : overviewPage()
  app.innerHTML = `<div class="app-layout">${sidebar()}<section class="workspace"><div class="notice" id="notice" hidden></div>${page}<footer>Сделано с заботой о твоём движении <span>✳</span></footer></section></div>`
  document.querySelectorAll('[data-page]').forEach(button => button.addEventListener('click', () => { state.page = button.dataset.page; render() }))
  document.querySelector('#logout').addEventListener('click', signOut)
  document.querySelectorAll('[data-period]').forEach(button => button.addEventListener('click', () => { state.period = button.dataset.period; render() }))
  document.querySelectorAll('#exercise-filter').forEach(select => select.addEventListener('change', () => { state.exerciseId = select.value; render() }))
  document.querySelectorAll('[data-group]').forEach(button => button.addEventListener('click', () => { state.catalogGroup = button.dataset.group; render() }))
  document.querySelector('#entry-form')?.addEventListener('submit', saveEntry)
  document.querySelectorAll('[data-delete-entry]').forEach(button => button.addEventListener('click', () => deleteEntry(button.dataset.deleteEntry)))
  document.querySelector('#new-exercise')?.addEventListener('click', () => exerciseModal())
  document.querySelectorAll('[data-edit-exercise]').forEach(button => button.addEventListener('click', () => exerciseModal(exerciseById(button.dataset.editExercise))))
  document.querySelectorAll('[data-delete-exercise]').forEach(button => button.addEventListener('click', () => deleteExercise(button.dataset.deleteExercise)))
  document.querySelectorAll('[data-record-exercise]').forEach(button => button.addEventListener('click', () => { state.page = 'diary'; render(); document.querySelector('[name="exerciseId"]').value = button.dataset.recordExercise; document.querySelector('#entry-form').scrollIntoView({ behavior: 'smooth', block: 'center' }) }))
}

async function saveEntry(event) {
  event.preventDefault()
  try {
    await api('/api/entries', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) })
    await loadData()
    render()
    message('Тренировка добавлена в дневник', 'success')
  } catch (error) { message(error.message) }
}

async function deleteEntry(id) {
  if (!confirm('Удалить эту запись из дневника?')) return
  try { await api(`/api/entries/${id}`, { method: 'DELETE' }); await loadData(); render(); message('Запись удалена', 'success') } catch (error) { message(error.message) }
}

async function deleteExercise(id) {
  if (!confirm('Удалить упражнение из каталога?')) return
  try { await api(`/api/exercises/${id}`, { method: 'DELETE' }); await loadData(); render(); message('Упражнение удалено', 'success') } catch (error) { message(error.message) }
}

async function loadData() {
  const [me, exercises, entries] = await Promise.all([api('/api/me'), api('/api/exercises'), api('/api/entries?period=all')])
  state.user = me.user
  state.exercises = exercises
  state.entries = entries
}

function signOut() {
  state.token = null
  state.user = null
  localStorage.removeItem(tokenKey)
  renderLogin()
}

if (state.token) loadData().then(render).catch(signOut)
else renderLogin()
