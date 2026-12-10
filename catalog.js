const mainPrice = { minMonths: 3, months: 18, monthly: 14000, total: 252000 };
const officialPrice = { installments: [], bankInstallments: true };

export const initialCourses = [
  {
    id: '3d', category: '3d', title: '3D-моделирование',
    summary: 'Персонажи, техника и окружение с нуля',
    description: 'Научитесь моделировать и текстурировать персонажей, технику и окружение, а также готовить модели к переносу в игровой движок.',
    tools: ['Maya', 'ZBrush', 'Blender', 'Substance Painter'],
    project: 'От формы и сетки к готовой игровой модели',
    ...mainPrice,
  },
  {
    id: '2d', category: '2d', title: 'Цифровой рисунок',
    summary: 'От наброска до иллюстрации для портфолио',
    description: 'Научитесь создавать персонажей, предметы, локации и интерьеры. Пройдёте путь от первого эскиза до оформленной работы для портфолио.',
    tools: ['Photoshop', 'Illustrator'], project: 'От эскиза к готовой иллюстрации',
    ...mainPrice,
  },
  {
    id: 'gamedev', category: 'games', title: 'Разработка игр на Unity',
    summary: 'От концепта до рабочего прототипа',
    description: 'Разработаете концепт, поработаете с игровой графикой и 3D-моделями, освоите программирование на C# и соберёте рабочий прототип игры.',
    tools: ['Unity', 'C#', 'Blender'], project: 'Собственный игровой прототип',
    ...mainPrice,
  },
  {
    id: 'ai', category: 'ai', title: 'Работа с нейросетями',
    summary: 'Изображения, тексты, 3D-сцены и видео',
    description: 'Научитесь формулировать задачи для AI-моделей, создавать тексты и изображения, работать с 3D-сценами и видео. Короткая программа строится на практических заданиях.',
    tools: ['ChatGPT', 'Gemini', 'Claude'], project: 'От запроса к визуальному результату',
    months: 3, monthly: 10000, total: 30000,
  },
].map((course, index) => ({ ...course, ...officialPrice, position: (index + 1) * 10, media: [], status: 'published' }));
