# Атлас сердца человека

Интерактивная анатомия и учебная демонстрация четырёх фаз работы желудочков. Полупрозрачные ткани сохраняют контекст при выборе полости или клапана. Четыре схематических клапана размещены приблизительно у соответствующих входов и выходов. Фазы можно выбирать вручную на паузе, а при запуске доступны пять ритмов и замедление.

```powershell
npm ci
npm run dev
npm run build
```

Статическая сборка находится в папке `dist`. При сборке также создаётся автономный `heart-atlas.html`.

Анатомическая модель: BodyParts3D © Database Center for Life Science, адаптация [OrganUI](https://github.com/organui/heart-3d), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). В атласе изменены цвета структур и добавлены схемы клапанов. Учебные источники: [NHLBI](https://www.nhlbi.nih.gov/health/heart/heart-beats) и [OpenStax](https://openstax.org/books/anatomy-and-physiology-2e/pages/19-1-heart-anatomy).
