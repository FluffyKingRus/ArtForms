const mainPrice = {
  months: 18, monthly: 14000, total: 252000,
  installments: [{ months: 24, monthly: 10500 }],
};

export const initialCourses = [
  {
    id: '2d', category: '2d', title: '2D-графика',
    summary: 'Иллюстрации и концепты с нуля',
    description: 'Научитесь создавать иллюстрации, концепты, персонажей и окружение для игр, кино и рекламы.',
    tools: ['Photoshop', 'Illustrator'], project: 'От эскиза к готовой иллюстрации',
    ...mainPrice,
  },
  {
    id: '3d', category: '3d', title: '3D-графика',
    summary: 'Моделирование и текстуры с нуля',
    description: 'Изучите моделирование, текстурирование, анимацию и симуляцию физики. Выберите специализацию: персонажи, техника и объекты (Hard Surface), окружение или 3D-дженералист.',
    tools: ['Maya', 'ZBrush', 'Blender', 'Substance Painter'],
    project: 'От формы и сетки к готовым материалам',
    ...mainPrice,
  },
  {
    id: 'gamedev', category: 'games', title: 'GameDev',
    summary: 'Разработка собственных игр',
    description: 'Создавайте игровые механики, собирайте уровни и работайте с игровыми объектами. Соберите собственный игровой проект.',
    tools: ['Unity', 'Blender'], project: 'От блокаута к игровой сцене',
    ...mainPrice,
  },
  {
    id: 'ai', category: 'ai', title: 'AI / Нейросети',
    summary: 'Нейросети для работы и личных проектов',
    description: 'Генерируйте тексты и изображения, работайте с промптами, создавайте AI-агентов и автоматизируйте задачи.',
    tools: ['ChatGPT', 'Gemini', 'Claude'], project: 'От запроса к визуальному результату',
    months: 3, monthly: 10000, total: 30000,
    installments: [{ months: 6, monthly: 5000 }, { months: 10, monthly: 3000 }, { months: 12, monthly: 2500 }],
  },
  {
    id: 'unity', category: 'unity', title: 'Unity для подростков',
    summary: 'Разработка игр на Unity',
    description: 'Курс разработки игр на Unity для подростков. На пробном уроке можно познакомиться с программой и преподавателем.',
    tools: ['Unity'], project: 'От первой механики к игровому уровню',
    months: 9, monthly: 12000, total: 108000,
    installments: [{ months: 12, monthly: 9000 }, { months: 18, monthly: 6000 }, { months: 24, monthly: 4500 }],
  },
].map((course, index) => ({ ...course, position: (index + 1) * 10, media: [], status: 'published' }));
