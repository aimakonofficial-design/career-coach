# ML glossary: English, Russian, Uzbek

> **WARNING: the Uzbek column is unreviewed.**
> Every Uzbek entry below is a machine-proposed draft. No native speaker has reviewed any of it. SPEC section 7 states that no Uzbek ML terminology standard exists yet, so these are candidates, not established terms. "TBD" means no candidate was proposed because confidence was too low.
> **Do not use any Uzbek term from this file in published content until a native speaker has approved it and its status has been changed to "approved".**

## How this file is used

- The translator agent takes terminology from this file and maintains it; native speakers approve it (SPEC section 15).
- For Uzbek, a full native read of the first five courses fixes the glossary before translation is scaled (SPEC section 15). SPEC section 12, decision 6, asks the owner to name the native speaker who will review it; no reviewer is recorded here yet.
- Uzbek is written in Latin script (SPEC section 7). This file uses the standard letters oʻ and gʻ (with ʻ, U+02BB) and the tutuq belgisi ʼ (U+02BC). Whether content files should use these characters or a plain ASCII apostrophe is an open decision for the reviewer.
- The Russian column is intended to be standard accepted terminology, but it has not been checked by a native-speaker reviewer for this project either. Where Russian usage has both a native term and a common loanword, both are given.

## Status values

- `draft, unreviewed`: the Uzbek cell is a machine proposal or TBD. This is the status of every row today.
- `approved`: a named native speaker approved the Uzbek term. Only a human sets this, with the reviewer's name and date in the Notes section.

## Terms

| English                          | Russian                                      | Uzbek (Latin)                    | Status            |
| -------------------------------- | -------------------------------------------- | -------------------------------- | ----------------- |
| artificial intelligence (AI)     | искусственный интеллект (ИИ)                 | sunʼiy intellekt                 | draft, unreviewed |
| machine learning                 | машинное обучение                            | mashinali oʻqitish               | draft, unreviewed |
| deep learning                    | глубокое обучение                            | chuqur oʻqitish                  | draft, unreviewed |
| supervised learning              | обучение с учителем                          | TBD                              | draft, unreviewed |
| model                            | модель                                       | model                            | draft, unreviewed |
| algorithm                        | алгоритм                                     | algoritm                         | draft, unreviewed |
| training                         | обучение                                     | oʻqitish                         | draft, unreviewed |
| dataset                          | набор данных (датасет)                       | maʼlumotlar toʻplami             | draft, unreviewed |
| training / validation / test set | обучающая / валидационная / тестовая выборка | TBD                              | draft, unreviewed |
| feature                          | признак                                      | TBD                              | draft, unreviewed |
| label                            | метка                                        | TBD                              | draft, unreviewed |
| parameter                        | параметр                                     | parametr                         | draft, unreviewed |
| hyperparameter                   | гиперпараметр                                | giperparametr                    | draft, unreviewed |
| weight                           | вес                                          | TBD (candidates: vazn, ogʻirlik) | draft, unreviewed |
| bias (model parameter)           | смещение                                     | TBD                              | draft, unreviewed |
| loss function                    | функция потерь                               | yoʻqotish funksiyasi             | draft, unreviewed |
| gradient                         | градиент                                     | gradiyent                        | draft, unreviewed |
| gradient descent                 | градиентный спуск                            | gradiyent tushishi               | draft, unreviewed |
| backpropagation                  | обратное распространение ошибки              | TBD                              | draft, unreviewed |
| learning rate                    | скорость обучения                            | oʻqitish tezligi                 | draft, unreviewed |
| optimizer                        | оптимизатор                                  | optimizator                      | draft, unreviewed |
| epoch                            | эпоха                                        | TBD                              | draft, unreviewed |
| batch                            | батч (пакет)                                 | TBD                              | draft, unreviewed |
| overfitting                      | переобучение                                 | TBD                              | draft, unreviewed |
| underfitting                     | недообучение                                 | TBD                              | draft, unreviewed |
| regularization                   | регуляризация                                | regulyarizatsiya                 | draft, unreviewed |
| neural network                   | нейронная сеть                               | neyron tarmoq                    | draft, unreviewed |
| layer                            | слой                                         | qatlam                           | draft, unreviewed |
| activation function              | функция активации                            | aktivatsiya funksiyasi           | draft, unreviewed |
| classification                   | классификация                                | tasniflash                       | draft, unreviewed |
| regression                       | регрессия                                    | regressiya                       | draft, unreviewed |
| accuracy                         | доля правильных ответов (accuracy)           | TBD                              | draft, unreviewed |
| probability                      | вероятность                                  | ehtimollik                       | draft, unreviewed |
| vector                           | вектор                                       | vektor                           | draft, unreviewed |
| matrix                           | матрица                                      | matritsa                         | draft, unreviewed |
| tensor                           | тензор                                       | tenzor                           | draft, unreviewed |
| token                            | токен                                        | token                            | draft, unreviewed |
| embedding                        | эмбеддинг (векторное представление)          | TBD                              | draft, unreviewed |
| attention (mechanism)            | механизм внимания                            | diqqat mexanizmi                 | draft, unreviewed |
| transformer                      | трансформер                                  | transformer                      | draft, unreviewed |
| large language model (LLM)       | большая языковая модель (LLM)                | katta til modeli                 | draft, unreviewed |
| prompt                           | промпт (запрос)                              | TBD                              | draft, unreviewed |
| context window                   | контекстное окно                             | kontekst oynasi                  | draft, unreviewed |
| inference                        | инференс (вывод модели)                      | TBD                              | draft, unreviewed |
| fine-tuning                      | дообучение (тонкая настройка)                | TBD                              | draft, unreviewed |

## Uzbek UI strings

`messages/uz.json` (every Uzbek string in the app's interface and emails) has the same status as the Uzbek column above: **draft, unreviewed**. It was machine-written in Phase 0 and no native speaker has read it. It uses the typographic apostrophes ‘ and ’ (U+2018, U+2019) for oʻ/gʻ and the tutuq belgisi, while this glossary uses U+02BB and U+02BC; the reviewer should pick one convention for both.

Sign-off, when it happens, is recorded under "Approvals" below with the reviewer's name, the date and what was reviewed (glossary rows, `messages/uz.json`, or both). Rows marked TBD stay TBD until the reviewer supplies a term; nobody fills them by guessing.

## Notes for the reviewer

- Uzbek candidates are mostly either international loanwords in Uzbek spelling (model, algoritm, gradiyent, token) or literal renderings (yoʻqotish funksiyasi, kontekst oynasi, katta til modeli). Literal renderings in particular may not match what Uzbek-speaking practitioners actually say.
- "oʻqitish" versus "oʻrganish" for "learning/training" (machine learning, deep learning, learning rate) is unresolved and affects several rows; decide it once and apply it everywhere.
- Russian "accuracy": "точность" is widely used informally but also translates "precision", so the unambiguous form is given. The Uzbek cell is TBD for the same reason (accuracy and precision must get different terms).
- Russian "переобучение" means overfitting here, not retraining.
- Approvals: none yet.
