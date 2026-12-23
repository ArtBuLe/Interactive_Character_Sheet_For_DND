'use strict';
window.addEventListener('error',function(ev){try{
var s=document.getElementById('screen');if(!s)return;
if(s.querySelector('.boot-msg.err'))return;
s.innerHTML='<div class="boot-msg err"><b>Сбой.</b><br>'+String(ev.message||'Неизвестная ошибка').replace(/</g,'&lt;')+'<br><br>Попробуйте просто перезагрузить. Если повторяется — сброс данных.<br><button onclick="location.reload()">Перезагрузить</button><button class="ghost" onclick="try{localStorage.clear()}catch(e){};location.reload()">Сбросить данные</button></div>';
}catch(_){}});
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const h=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ic=(n,c='')=>`<svg class="ic ${c}" aria-hidden="true"><use href="#i-${n}"></use></svg>`;
const ava=(icon,cls='',img=null,style='')=>`<span class="ava ${cls}"${style?` style="${style}"`:''}>${img?`<img src="${img}" alt="">`:ic(icon||'user')}</span>`;
const uid=p=>p+Math.random().toString(36).slice(2,8);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const mod=s=>Math.floor((s-10)/2);
const fm=n=>(n>=0?'+':'−')+Math.abs(n);
const pbOf=l=>2+Math.floor((l-1)/4);
const AB=[{id:'str',n:'Сила',col:1,skills:['Атлетика']},{id:'dex',n:'Ловкость',col:1,skills:['Акробатика','Ловкость рук','Скрытность']},{id:'con',n:'Телосложение',col:1,skills:[]},{id:'int',n:'Интеллект',col:2,skills:['Анализ','История','Магия','Природа','Религия']},{id:'wis',n:'Мудрость',col:2,skills:['Восприятие','Выживание','Медицина','Проницательность','Уход за животными']},{id:'cha',n:'Харизма',col:2,skills:['Выступление','Запугивание','Обман','Убеждение']}];
const SKILLS=AB.flatMap(a=>a.skills.map(s=>[s,a.id]));
const ALIGN=['Законно-добрый','Нейтрально-добрый','Хаотично-добрый','Законно-нейтральный','Истинно нейтральный','Хаотично-нейтральный','Законно-злой','Нейтрально-злой','Хаотично-злой'];
const QSTAT=[['active','Активен','spark'],['done','Выполнен','check'],['failed','Провален','x'],['cancelled','Отменён','ban']];
const qStat=s=>QSTAT.find(x=>x[0]===s)||QSTAT[0];
function skillTotal(c,name){const d=SKILLS.find(s=>s[0]===name);let v=mod(c.abilities[d[1]]);if(c.expertise.includes(name))v+=(c.prof||pbOf(c.level))*2;else if(c.skillProfs.includes(name))v+=(c.prof||pbOf(c.level));return v}
function saveTotal(c,ab){return mod(c.abilities[ab])+(c.saveProfs.includes(ab)?(c.prof||pbOf(c.level)):0)}
function rollDie(sides){if(window.crypto&&crypto.getRandomValues){const b=new Uint32Array(1),lim=Math.floor(0x100000000/sides)*sides;do{crypto.getRandomValues(b)}while(b[0]>=lim);return b[0]%sides+1}return Math.floor(Math.random()*sides)+1}
function rollDice(str,crit){const m=/(\d+)\s*d\s*(\d+)\s*([+-]\s*\d+)?/i.exec(str||'');if(!m){const f=parseInt(str)||0;return{total:f,txt:String(f)}}let n=+m[1]*(crit?2:1),d=+m[2],f=m[3]?parseInt(m[3].replace(/\s/g,'')):0,t=f;for(let i=0;i<n;i++)t+=rollDie(d);return{total:Math.max(0,t),txt:`${n}d${d}${f?(f>0?'+'+f:f):''} = ${t}`}}
function hpCls(p){return p<=.25?'low':p<=.5?'warn':''}
function hpBar(cur,max){const p=max>0?cur/max:0;return`<div class="hpbar ${hpCls(p)}"><i style="width:${clamp(p*100,0,100)}%"></i></div>`}
const walletCp=c=>c.coins.cp+c.coins.sp*10+c.coins.gp*100+c.coins.ep*50+c.coins.pp*1000;
function spendCp(c,cost){const w=walletCp(c);if(w<cost)return false;let r=w-cost;
c.coins.pp=Math.floor(r/1000);r%=1000;c.coins.gp=Math.floor(r/100);r%=100;c.coins.ep=Math.floor(r/50);r%=50;c.coins.sp=Math.floor(r/10);c.coins.cp=r%10;return true}
const moneyStr=c=>`${c.coins.gp} зм · ${c.coins.sp} см · ${c.coins.cp} мм`+(c.coins.ep?` · ${c.coins.ep} эм`:'')+(c.coins.pp?` · ${c.coins.pp} пм`:'');
function imgPick(path,img,size=64){return`<label class="imgpick" style="width:${size}px;height:${size}px" title="Загрузить изображение">${img?`<img src="${img}" alt="">`:`<span>${ic('upload')}</span>`}<input type="file" accept="image/*" data-imgfor="${path}" style="display:none"></label>`}
function tmpPick(key,size=72){const img=UI.tmp[key];return`<label class="imgpick" style="width:${size}px;height:${size}px" title="Загрузить изображение">${img?`<img src="${img}" alt="">`:`<span>${ic('upload')}</span>`}<input type="file" accept="image/*" data-imgtmp="${key}" style="display:none"></label>`}
/* ================= данные ================= */
const V=12,KEY='dms-gm-v12';
function mkChar(o){return Object.assign({inspiration:false,xp:7350,level:5,prof:3,hpTemp:0,hitDice:'5d8',dicenow:5,diemax:5,die:'d8',deathS:{s:0,f:0},saveProfs:[],skillProfs:[],expertise:[],attacks:[],features:'',traits:'',ideals:'',bonds:'',flaws:'',equipment:'',languages:'Общий',shield:false,conditions:'',exh:0,init:0,goals:'',look:'',bio:'',notes:'',atkText:'',img:null,size:'medium',inventory:[],spells:{ability:'',slots:[0,0,0,0,0,0,0,0,0],list:[]},coins:{cp:0,sp:0,gp:0,ep:0,pp:0},att:[{on:false,name:''},{on:false,name:''},{on:false,name:''}]},o)}
const SEED={v:V,screen:'rooms',session:null,playerScreen:'combat',activeRoom:'r1',diceLog:[],activeScene:'sc1',scenes:[],combat:null,
rooms:[
{id:'r1',name:'Проклятие Чёрного Кургана',system:'D&D 5e',players:4,note:'Сессия 12 · Склеп под курганом',status:'active'},
{id:'r2',name:'Таверна «Пьяный Грифон»',system:'D&D 5e',players:3,note:'Ваншот на пятницу, почти готов',status:'pause'},
{id:'r3',name:'Пески Анауроха',system:'Своя система',players:5,note:'Караван дошёл до оазиса',status:'pause'}],
chars:[
mkChar({id:'c1',name:'Эйра Лунная Пыль',race:'Эльф (высший)',cls:'Волшебница',subclass:'Школа Воплощения',background:'Мудрец',align:'Нейтрально-добрый',portrait:{icon:'staff'},die:'d6',hitDice:'5d6',init:2,
abilities:{str:8,dex:14,con:12,int:17,wis:12,cha:10},saveProfs:['int','wis'],skillProfs:['Магия','История','Анализ','Восприятие'],
ac:13,speed:30,hpMax:32,hpCur:26,attacks:[{name:'Огненный снаряд',bonus:'+6',dmg:'2d10',note:'заговор, 120 фт'},{name:'Кинжал',bonus:'+5',dmg:'1d4+2',note:'фехтовальное'},{name:'Волшебный посох',bonus:'+2',dmg:'1d6-1',note:''}],
features:'Арканное восстановление: раз в день восстанавливает ячейки суммарно до 3 уровня.\nВаяние заклинаний: союзники в области заклинания автоматически преуспевают в спасброске и не получают урона.',
traits:'Говорит цитатами из фолиантов.',ideals:'Знание принадлежит всем.',bonds:'Ищет пропавшего наставника Алдуса.',flaws:'Не может пройти мимо закрытой книги.',
equipment:'Посох, кинжал, книга заклинаний, чернила и перо, мешочек с фокусировкой, 12 зм.',languages:'Общий, Эльфийский, Драконий, Небесный',
goals:'Найти Алдуса и расшифровать запретную страницу.',look:'Серебристые волосы, чернильные пятна на пальцах, мантия цвета ночного неба.',bio:'Ученица Алдуса, бежавшая из академии после его исчезновения.',notes:'Книга заклинаний пахнет озоном перед дождём.',atkText:'Огненные ладони — конус 15 фт, 3d6, спасбросок ЛОВ.\nЩит — реакция, +5 КД.',
inventory:['Книга заклинаний × 1','Чернила (унция) × 1'],coins:{cp:0,sp:4,gp:12,ep:0,pp:0},
spells:{ability:'int',slots:[4,3,2,0,0,0,0,0,0],list:[
{lvl:0,name:'Огненный снаряд',time:'1 действие',range:'120 фт',k:true,r:false,m:true,note:'2d10 огня'},
{lvl:0,name:'Волшебная рука',time:'1 действие',range:'30 фт',k:true,r:false,m:true,note:''},
{lvl:1,name:'Щит',time:'1 реакция',range:'на себя',k:true,r:false,m:true,note:'+5 КД'},
{lvl:1,name:'Огненные ладони',time:'1 действие',range:'конус 15 фт',k:true,r:false,m:true,note:'3d6, ЛОВ'},
{lvl:2,name:'Туманный шаг',time:'1 бонус',range:'на себя',k:true,r:false,m:false,note:'телепорт 30 фт'},
{lvl:2,name:'Паутина',time:'1 действие',range:'60 фт',k:true,r:false,m:true,note:'концентрация'},
{lvl:3,name:'Огненный шар',time:'1 действие',range:'150 фт',k:true,r:false,m:true,note:'8d6, ЛОВ'}]},
combat:{res:[{n:'Ячейки 1 круга',used:1,max:4},{n:'Ячейки 2 круга',used:0,max:3},{n:'Ячейки 3 круга',used:1,max:2}],abilities:[{n:'Огненные ладони',cost:'a',dmg:'3d6',res:0,desc:'Конус 15 фт, спасбросок ЛОВ'},{n:'Щит',cost:'r',res:0,desc:'+5 КД до начала следующего хода'},{n:'Туманный шаг',cost:'b',res:1,desc:'Телепорт на 30 фт'}]}}),
mkChar({id:'c2',name:'Торин Камнещит',race:'Дворф (холмовой)',cls:'Воин',subclass:'Чемпион',background:'Солдат',align:'Законно-добрый',portrait:{icon:'axe'},die:'d10',hitDice:'5d10',init:1,shield:true,
abilities:{str:17,dex:12,con:16,int:10,wis:13,cha:8},saveProfs:['str','con'],skillProfs:['Атлетика','Запугивание','Выживание'],
ac:18,speed:25,hpMax:52,hpCur:47,attacks:[{name:'Боевой топор',bonus:'+6',dmg:'1d8+3',note:'универсальное'},{name:'Метательный топор',bonus:'+6',dmg:'1d6+3',note:'20/60 фт'},{name:'Арбалет тяжёлый',bonus:'+4',dmg:'1d10+1',note:'100/400 фт'}],
features:'Боевой стиль «Оборона»: +1 КД в доспехе.\nВсплеск действий: одно дополнительное действие (1/отдых).\nДворфийская устойчивость: преимущество на спасброски от яда.',
traits:'Считает каждый долг до медяка.',ideals:'Слово крепче стали.',bonds:'Клан Камнещитов держит Врата.',flaws:'Сначала бьёт, потом спрашивает.',
equipment:'Кольчуга, щит с гербом клана, боевой топор, 2 метательных топора, арбалет и 20 болтов, 27 зм.',languages:'Общий, Дворфийский',
goals:'Вернуть клану честь и закрыть долг Вратам.',look:'Борода заплетена в три косы, шрам через бровь, щит в зазубринах.',bio:'Сержант гарнизона Врат, ушедший в отставку после осады.',notes:'Щит треснул у мельницы — Бранд взялся перековать.',atkText:'Второе дыхание — бонус, 1d10+5 ХП.\nВсплеск действий — дополнительное действие.',
inventory:['Рацион (1 день) × 5','Верёвка пеньковая (50 фт) × 1'],coins:{cp:0,sp:0,gp:27,ep:0,pp:0},att:[{on:true,name:'Пояс силы великана (ослаблен)'}],
combat:{res:[{n:'Второе дыхание',used:0,max:1},{n:'Всплеск действий',used:1,max:1}],abilities:[{n:'Второе дыхание',cost:'b',heal:'1d10+5',self:true,res:0,desc:'Восстанавливает собственные ХП'},{n:'Всплеск действий',cost:'f',res:1,grant:'a',desc:'Дополнительное действие в этом ходу'}]}}),
mkChar({id:'c3',name:'Лиэль Тихолист',race:'Полуэльф',cls:'Плут',subclass:'Воровка',background:'Беспризорница',align:'Хаотично-добрый',portrait:{icon:'dagger'},die:'d8',hitDice:'5d8',init:4,
abilities:{str:10,dex:18,con:13,int:12,wis:14,cha:14},saveProfs:['dex','int'],skillProfs:['Скрытность','Ловкость рук','Восприятие','Обман','Акробатика'],expertise:['Скрытность','Ловкость рук'],
ac:15,speed:30,hpMax:38,hpCur:33,attacks:[{name:'Рапира',bonus:'+7',dmg:'1d8+4',note:'фехтовальное'},{name:'Короткий лук',bonus:'+7',dmg:'1d6+4',note:'80/320 фт'},{name:'Кинжал',bonus:'+7',dmg:'1d4+4',note:'метательный 20/60'}],
features:'Скрытая атака 3d6: раз в ход при преимуществе или союзнике у цели.\nХитрое действие (бонус): Рывок, Отход или Засада.\nНевероятное уклонение (реакция): вдвое меньше урона от одной атаки.',
traits:'Коллекционирует чужие секреты.',ideals:'Свобода дороже золота.',bonds:'Должна приюту «Тёплая крыша».',flaws:'Карманник не может не карманить.',
equipment:'Кожаный доспех, рапира, короткий лук и 20 стрел, 2 кинжала, воровские инструменты, плащ теней, 34 зм.',languages:'Общий, Эльфийский, Воровской жаргон',
goals:'Выкупить дом приюта и найти сестру, укравшую её имя.',look:'Короткая стрижка, плащ не по росту, улыбается только уголком рта.',bio:'Выросла в приюте «Тёплая крыша», ушла в воровки в двенадцать.',notes:'Самозванка в Гринхольме подписывается её именем.',atkText:'Скрытая атака 3d6 — при преимуществе или союзнике у цели.',
inventory:['Воровские инструменты × 1','Зелье лечения × 2'],coins:{cp:0,sp:0,gp:34,ep:0,pp:0},att:[{on:true,name:'Плащ теней'}],
combat:{res:[{n:'Плащ теней',used:0,max:2}],abilities:[{n:'Хитрое действие',cost:'b',desc:'Рывок, Отход или Засада'},{n:'Невероятное уклонение',cost:'r',desc:'Вдвое меньше урона от одной атаки'},{n:'Тень плаща',cost:'a',res:0,desc:'Невидимость до конца следующего хода'}]}}),
mkChar({id:'c4',name:'Брат Освальд',race:'Человек',cls:'Жрец',subclass:'Домен Жизни',background:'Послушник',align:'Нейтрально-добрый',portrait:{icon:'hammer'},die:'d8',hitDice:'5d8',init:0,shield:true,
abilities:{str:14,dex:10,con:14,int:11,wis:17,cha:13},saveProfs:['wis','cha'],skillProfs:['Медицина','Проницательность','Религия','Убеждение'],
ac:18,speed:30,hpMax:44,hpCur:41,attacks:[{name:'Боевой молот',bonus:'+5',dmg:'1d8+2',note:''},{name:'Священное пламя',bonus:'СЛ 14',dmg:'2d8',note:'заговор, ЛОВ',kind:'save'}],
features:'Божественный канал: Изгнание нежити / Сохранение жизни.\nУченик жизни: лечение заклинаниями усиливается на 2 + уровень заклинания.',
traits:'Благословляет даже суп.',ideals:'Милосердие — это сила.',bonds:'Абатство Святой Агнессы.',flaws:'Верит каждому встречному плакальщику.',
equipment:'Кольчуга, щит с символом Агнессы, боевой молот, священный символ, молитвенник, 19 зм.',languages:'Общий, Небесный',
goals:'Вернуть кости Агнессы и освятить колокол.',look:'Тонзура, добрые глаза, вечно испачканные мелом рукава.',bio:'Потомок последнего звонаря Агнессы; слышит колокол во сне.',notes:'Аббат просит отчёт о чуде. Чуда пока не было.',atkText:'Лечащее слово — бонус, 1d4+7.\nНаправляющий снаряд — 4d6, союзник получает преим.',
inventory:['Молитвенник × 1','Святая вода (флакон) × 1'],coins:{cp:0,sp:0,gp:19,ep:0,pp:0},att:[{on:true,name:'Чётки молитвы'}],
spells:{ability:'wis',slots:[4,3,2,0,0,0,0,0,0],list:[
{lvl:0,name:'Священное пламя',time:'1 действие',range:'60 фт',k:true,r:false,m:true,note:'2d8, ЛОВ'},
{lvl:0,name:'Уход за умирающим',time:'1 действие',range:'касание',k:true,r:false,m:false,note:''},
{lvl:1,name:'Лечащее слово',time:'1 бонус',range:'60 фт',k:true,r:false,m:false,note:'1d4+7'},
{lvl:1,name:'Благословение',time:'1 действие',range:'30 фт',k:true,r:false,m:true,note:'концентрация'},
{lvl:1,name:'Направляющий снаряд',time:'1 действие',range:'120 фт',k:true,r:false,m:false,note:'4d6'},
{lvl:2,name:'Духовное оружие',time:'1 бонус',range:'60 фт',k:true,r:false,m:false,note:'1d8+3'},
{lvl:3,name:'Оживление',time:'1 действие',range:'касание',k:true,r:false,m:true,note:'3d8+3'}]},
combat:{res:[{n:'Ячейки 1 круга',used:2,max:4},{n:'Ячейки 2 круга',used:1,max:3},{n:'Ячейки 3 круга',used:0,max:2},{n:'Божественный канал',used:0,max:1}],abilities:[{n:'Лечащее слово',cost:'b',heal:'1d4+7',res:0,desc:'Лечение союзника на 60 фт'},{n:'Направляющий снаряд',cost:'a',dmg:'4d6',res:0,desc:'Луч излучения; союзник получает преим. на след. атаку'},{n:'Изгнание нежити',cost:'a',res:3,desc:'Нежить в 30 фт: спасбросок МДР или бегство'}]}})],
bestiary:[
{id:'b1',name:'Страж Кургана',kind:'Существо',type:'Нежить',cr:'7',hpMax:200,hpCur:117,ac:17,speed:30,portrait:{icon:'ghost'},img:null,abilities:{str:18,dex:10,con:18,int:6,wis:12,cha:5},
attacks:[{name:'Ржавая коса',bonus:'+7',dmg:'2d10+4'},{name:'Могильный луч',bonus:'+5',dmg:'3d8'}],
traits:[{n:'Вопль ужаса',desc:'Все в 30 фт: спасбросок МДР 14 или испуг на 1 минуту',cost:'a',uses:1},{n:'Туманный шаг',desc:'Телепорт на 30 фт в видимую точку',cost:'b',uses:3},{n:'Неумолимая стойкость',desc:'При падении до 0 ХП один раз остаётся с 1 ХП',cost:'',uses:0}],
fullDesc:'В доспехе — прах последнего жреца Агнессы. Пока в сердце кургана горит чёрный огонь, страж восстаёт вновь. Боится колокольного звона.',publicDesc:'Высокая фигура в ржавых латах, из-под шлема сочится могильный туман. В руках — коса с зазубринами.'},
{id:'b2',name:'Волк-скелет',kind:'Существо',type:'Нежить',cr:'1/2',hpMax:26,hpCur:26,ac:13,speed:40,portrait:{icon:'wolf'},img:null,abilities:{str:14,dex:15,con:12,int:2,wis:10,cha:4},
attacks:[{name:'Костяные клыки',bonus:'+4',dmg:'1d6+2'}],traits:[{n:'Хрупкие кости',desc:'Уязвимость к дробящему урону',cost:'',uses:0}],
fullDesc:'Собран некромантом из останков волкодавов. Реагирует на звон монет — почему-то.',publicDesc:'Скелет крупного волка, глазницы горят тусклым огнём.'},
{id:'b3',name:'Культист Чёрного Кургана',kind:'Существо',type:'Гуманоид',cr:'1',hpMax:33,hpCur:33,ac:12,speed:30,portrait:{icon:'skull'},img:null,abilities:{str:11,dex:12,con:10,int:10,wis:11,cha:13},
attacks:[{name:'Ритуальный кинжал',bonus:'+4',dmg:'1d4+2'}],traits:[{n:'Чёрная молитва',desc:'+2 КД союзнику до конца следующего хода',cost:'b',uses:1},{n:'Тёмное благословение',desc:'+1d4 к спасброскам от заклинаний',cost:'',uses:0}],
fullDesc:'Служит «Голосу под курганом». На запястье — клеймо в виде спирали. Знает про тайник в склепе.',publicDesc:'Фигура в балахоне цвета земли, шепчет на мёртвом языке.'},
{id:'b4',name:'Болотный тролль',kind:'Существо',type:'Великан',cr:'5',hpMax:84,hpCur:84,ac:15,speed:30,portrait:{icon:'skull'},img:null,abilities:{str:18,dex:13,con:20,int:7,wis:9,cha:7},
attacks:[{name:'Когти',bonus:'+7',dmg:'2d6+4'},{name:'Дубина с шипами',bonus:'+7',dmg:'2d8+4'}],traits:[{n:'Регенерация',desc:'10 ХП в начале хода; не работает после огня или кислоты',cost:'',uses:0}],
fullDesc:'Держит мост через топь. Берёт плату «по одному зубу с путника». В желудке — обручальное кольцо пасечника.',publicDesc:'Огромный, поросший мхом; пахнет тиной и старым мясом.'},
{id:'b5',name:'Ведьма Морвена',kind:'НПС',type:'Гуманоид (фея)',cr:'4',hpMax:58,hpCur:58,ac:14,speed:30,portrait:{icon:'witch'},img:null,abilities:{str:9,dex:14,con:12,int:15,wis:16,cha:17},
attacks:[{name:'Порча',bonus:'+6',dmg:'2d8+2'}],traits:[{n:'Обличье вороны',desc:'Превращается в ворону по желанию',cost:'b',uses:0}],
fullDesc:'Торгует воспоминаниями. За «первый смех ребёнка» снимет половину проклятия. Знает истинное имя Стража.',publicDesc:'Собирательница трав с берега. Глаза слишком молодые для этого лица.'},
{id:'b6',name:'Трактирщик Гримм',kind:'НПС',type:'Гуманоид',cr:'0',hpMax:9,hpCur:9,ac:10,speed:30,portrait:{icon:'mug'},img:null,abilities:{str:12,dex:10,con:11,int:11,wis:13,cha:14},
attacks:[{name:'Скалка',bonus:'+2',dmg:'1d4'}],traits:[{n:'Бывший сержант',desc:'Соберёт ополчение за ночь',cost:'',uses:0}],
fullDesc:'Прячет под полом дезертирские знаки отличия. Слухи продаёт за новости, не за золото.',publicDesc:'Добродушный, хромает на левую ногу. Наливает «до края и сверх».'}],
factions:[
{id:'f1',name:'Орден Святой Агнессы',img:null,known:true,country:'Вестмарш',city:'Ольховый Дол',goals:'Погасить чёрный огонь, вернуть колокол и кости святой.',info:'Церковный орден, хранящий память о святой Агнессе. Аббат Клемент принимает послушников и платит за реликвии.',members:[{npc:'b6',open:true},{npc:'b5',open:false}]},
{id:'f2',name:'Спираль под курганом',img:null,known:false,country:'Вестмарш',city:'Ольховый Дол',goals:'Пробудить Голос и погасить колокол навсегда.',info:'Тайная секта культистов, служащая «Голосу под курганом».',members:[{npc:'b3',open:true},{npc:'b1',open:false}]},
{id:'f3',name:'Гильдия Медовых Луг',img:null,known:true,country:'Вестмарш',city:'Медовые Луга',goals:'Вернуть пасечника и защитить ульи от того, что живёт под мостом.',info:'Пасечная община и торговцы мёдом. Собирает ополчение по звону общего колокола.',members:[{npc:'b4',open:false}]}],
void:{pool:[
{id:'v1',title:'Шёпот в костях',desc:'Заражённый шепчет по ночам. Спасбросок МДР 12 или −1 к проверкам до рассвета.'},
{id:'v2',title:'Голод пустоты',desc:'Раз в день пустота требует чужой боли. Иначе −2 к броскам атаки до конца дня.'},
{id:'v3',title:'Чёрные вены',desc:'Вены темнеют. Уязвимость к некротике, пока заражение выше 50%.'},
{id:'v4',title:'Зов кургана',desc:'Во сне тянет к кургану. При долгом отдыхе вне кургана — спасбросок МДР 14 или истощение +1.'}],
ent:{c3:{pct:35,quests:['v1']},b1:{pct:62,quests:['v3','v4']},c1:{pct:10,quests:[]}}},
shops:[
{id:'t1',name:'Кузница Бранда',icon:'hammer',items:[
{id:'i11',name:'Длинный меч',desc:'Ручная ковка, клеймо молота',price:15,avail:2,total:3,icon:'sword',img:null},
{id:'i12',name:'Щит стальной',desc:'С умбоном, ремни новые',price:10,avail:1,total:2,icon:'shield',img:null},
{id:'i13',name:'Кольчуга',desc:'Кольца проклёпаны, не сварены',price:75,avail:1,total:1,icon:'shield',img:null},
{id:'i14',name:'Боевой топор',desc:'Баланс под дворфийскую руку',price:10,avail:2,total:2,icon:'axe',img:null},
{id:'i15',name:'Метательные топоры (2)',desc:'Пара, заточка «под палец»',price:5,avail:3,total:4,icon:'axe',img:null}]},
{id:'t2',name:'Котёл и Колба',icon:'flask',items:[
{id:'i21',name:'Зелье лечения',desc:'2d4+2 ХП, пахнет вишней',price:50,avail:4,total:6,icon:'flask',img:null},
{id:'i22',name:'Зелье огненного дыхания',desc:'Три выдоха пламени, не глотать',price:150,avail:1,total:2,icon:'flask',img:null},
{id:'i23',name:'Противоядие',desc:'Преимущество на спасброски от яда, 1 час',price:50,avail:2,total:2,icon:'flask',img:null},
{id:'i24',name:'Зелье невидимости',desc:'Зарезервировано за Гервеем',price:180,avail:0,total:1,icon:'flask',img:null},
{id:'i25',name:'Масло скольжения',desc:'Как «свобода движений», 8 часов',price:90,avail:1,total:1,icon:'flask',img:null}]},
{id:'t3',name:'Припасы Торви',icon:'box',items:[
{id:'i31',name:'Верёвка пеньковая (50 фт)',desc:'Держит слона, проверено',price:1,avail:8,total:10,icon:'box',img:null},
{id:'i32',name:'Рацион (1 день)',desc:'Сухари, сыр, вяленое мясо',price:0.5,avail:14,total:20,icon:'box',img:null},
{id:'i33',name:'Крюк-кошка',desc:'С загибом под камень',price:2,avail:2,total:3,icon:'box',img:null},
{id:'i34',name:'Спальный мешок',desc:'Двойная шерсть, не мокнет',price:1,avail:4,total:5,icon:'box',img:null},
{id:'i35',name:'Трутовница',desc:'Огниво в комплекте',price:1,avail:6,total:8,icon:'box',img:null}]},
{id:'t4',name:'Фолианты Эзры',icon:'scroll',items:[
{id:'i41',name:'Свиток «Огненный шар»',desc:'8d6, читается с придыханием',price:300,avail:1,total:1,icon:'scroll',img:null},
{id:'i42',name:'Свиток «Лечение ран»',desc:'1d8+4, пергамент мягкий',price:60,avail:2,total:3,icon:'scroll',img:null},
{id:'i43',name:'Свиток «Защита от добра и зла»',desc:'Против нежити и фей — то, что надо',price:90,avail:1,total:2,icon:'scroll',img:null},
{id:'i44',name:'Чернила (унция)',desc:'Не выцветают сто лет',price:10,avail:3,total:3,icon:'scroll',img:null},
{id:'i45',name:'Пустая книга заклинаний',desc:'100 листов веленевой бумаги',price:50,avail:1,total:1,icon:'book',img:null}]}],
events:{cats:[{id:'road',name:'Дорога',icon:'wind'},{id:'town',name:'Город',icon:'home'},{id:'barrow',name:'Курган',icon:'skull'},{id:'weather',name:'Погода',icon:'cloud'}],
list:[
{id:'e1',cat:'road',title:'Сломанная ось',desc:'Купеческая телега перекрыла тракт. Купец предлагает скидку, если поможете… или это засада?',img:null},
{id:'e2',cat:'road',title:'Похоронная процессия',desc:'Молчаливые фигуры несут пустой гроб. Никто не отвечает на вопросы.',img:null},
{id:'e3',cat:'road',title:'Мост из костей',desc:'Старый мост заменён новым — белым и подозрительно тёплым.',img:null},
{id:'e4',cat:'road',title:'Попутчик без тени',desc:'Весёлый бард идёт рядом. Тень его отсутствует даже в полдень.',img:null},
{id:'e5',cat:'town',title:'Колокол в полночь',desc:'Церковный колокол бьёт сам. Горожане делают вид, что не слышат.',img:null},
{id:'e6',cat:'town',title:'Аукцион диковин',desc:'У торговца — карта кургана. Продаёт только за воспоминание.',img:null},
{id:'e7',cat:'town',title:'Стража удвоена',desc:'После третьей пропажи патрули ходят парами и не заходят в переулки.',img:null},
{id:'e8',cat:'town',title:'Ребёнок с мелом',desc:'Рисует на воротах спираль культистов — и стирает, если заметить.',img:null},
{id:'e9',cat:'barrow',title:'Шёпот из стены',desc:'Камень повторяет имена живых членов отряда. Порядок — как умрут?',img:null},
{id:'e10',cat:'barrow',title:'Чёрный огонь',desc:'Факелы горят тёмным пламенем: свет есть, а тени — наоборот.',img:null},
{id:'e11',cat:'barrow',title:'Кости шевелятся',desc:'Скелеты в нишах поворачивают черепа вслед отряду.',img:null},
{id:'e12',cat:'barrow',title:'Дверь, которой не было',desc:'В конце коридора — дубовая дверь с тёплой ручкой.',img:null},
{id:'e13',cat:'weather',title:'Могильный туман',desc:'Видимость 15 фт. В тумане кто-то считает шаги вслух.',img:null},
{id:'e14',cat:'weather',title:'Дождь как пепел',desc:'Тёплые серые хлопья. Растения тянутся к ним.',img:null},
{id:'e15',cat:'weather',title:'Ветер с именами',desc:'Порывы выкрикивают имена. Одно — имя игрока.',img:null},
{id:'e16',cat:'weather',title:'Лунное затмение',desc:'Нежить получает +2 к атакам, пока луна скрыта.',img:null}],last:null},
quests:[
{id:'m1',kind:'main',scope:'common',charIds:[],img:null,title:'Снять проклятие Чёрного Кургана',giver:'Аббат Клемент',country:'Вестмарш',city:'Ольховый Дол',
tasks:[{id:'mt1',text:'Найти источник чёрного огня',state:'done'},{id:'mt2',text:'Добыть истинное имя Стража',state:'open'},{id:'mt3',text:'Погасить сердце кургана',state:'open'}],
publicDesc:'Мёртвые не спят, пока в сердце кургана горит чёрный огонь. Аббат просит остановить проклятие до новолуния.',
secretDesc:'Чёрный огонь питается памятью последнего жреца. Погасить его можно только колоколом Агнессы. Если Страж услышит своё имя, он вспомнит, кем был.',status:'active',issued:true,secretHidden:true},
{id:'m2',kind:'main',scope:'personal',charIds:['c4'],img:null,title:'Колокол Святой Агнессы',giver:'Аббат Клемент',country:'Вестмарш',city:'Ольховый Дол',
tasks:[{id:'mt4',text:'Отыскать затопленную крипту',state:'open'},{id:'mt5',text:'Поднять колокол',state:'open'},{id:'mt6',text:'Освятить его заново',state:'open'}],
publicDesc:'Аббат говорит, что колокол утерян сто лет назад. Освальд слышал его во сне — трижды, всегда в полночь.',
secretDesc:'Колокол звонит сам, когда рядом нежить. Слышит его только Освальд: он потомок последнего звонаря.',status:'active',issued:true,secretHidden:true},
{id:'s1',kind:'side',scope:'personal',charIds:['c2'],img:null,title:'Долг кузнеца',giver:'Бранд, кузнец',country:'Вестмарш',city:'Ольховый Дол',
tasks:[{id:'st1',text:'Выяснить, кому должен Бранд',state:'open'},{id:'st2',text:'Найти спицу из метеорита',state:'open'}],
publicDesc:'Кузница гудит по ночам, хотя горн холодный. Бранд просит не вмешиваться.',secretDesc:'Бранд задолжал «Голосу под курганом» три удара по наковальне в полнолуние.',status:'active',issued:true,secretHidden:true},
{id:'s2',kind:'side',scope:'personal',charIds:['c3'],img:null,title:'Украденное имя',giver:'Приют «Тёплая крыша»',country:'Вестмарш',city:'Гринхольм',
tasks:[{id:'st3',text:'Найти самозванку',state:'open'},{id:'st4',text:'Вернуть себе имя',state:'open'}],
publicDesc:'Кто-то в городе представляется именем Лиэль Тихолист. И делает это лучше, чем сама Лиэль.',secretDesc:'Самозванка — сестра Лиэль, считавшая её погибшей. Она собирает долг приюта, чтобы выкупить дом.',status:'active',issued:true,secretHidden:true},
{id:'s3',kind:'side',scope:'personal',charIds:['c1'],img:null,title:'Запретная страница',giver:'Книга заклинаний Эйры',country:'Вестмарш',city:'Вестмарш',
tasks:[{id:'st5',text:'Прочитать страницу вслух',state:'open'},{id:'st6',text:'Найти автора почерка',state:'open'}],
publicDesc:'В книге заклинаний проступает страница, которой Эйра не писала. Чернила ещё влажные.',secretDesc:'Страница пишется сама, почерком Алдуса. Прочитавший вслух отдаёт одно воспоминание.',status:'active',issued:true,secretHidden:true},
{id:'s4',kind:'side',scope:'personal',charIds:['c4'],img:null,title:'Кости святой Агнессы',giver:'Аббат Клемент',country:'Вестмарш',city:'Ольховый Дол',
tasks:[{id:'st7',text:'Осмотреть реликварий',state:'done'},{id:'st8',text:'Найти след воров',state:'open'},{id:'st9',text:'Выкупить кости у ведьмы',state:'open'}],
publicDesc:'Реликварий в склепе пуст. Замок не взломан — его открыли ключом, которого нет.',secretDesc:'Кости у Морвены. Она отдаст их за «первый смех ребёнка» — и это не метафора.',status:'active',issued:true,secretHidden:true},
{id:'s5',kind:'side',scope:'common',charIds:[],img:null,title:'Пропавший пасечник',giver:'Пасечная община',country:'Вестмарш',city:'Медовые Луга',
tasks:[{id:'st10',text:'Дойти до болотного моста',state:'done'},{id:'st11',text:'Договориться с троллем',state:'open'},{id:'st12',text:'Вернуть Милоша',state:'open'}],
publicDesc:'Милош не вернулся с болот. Община собрала 25 зм и просит привести его живым.',secretDesc:'Тролль берёт плату зубами. В желудке тролля — обручальное кольцо Милоша.',status:'active',issued:true,secretHidden:true},
{id:'s6',kind:'side',scope:'common',charIds:[],img:null,title:'Шёпот под мельницей',giver:'Мельник Хват',country:'Вестмарш',city:'Ольховый Дол',
tasks:[{id:'st13',text:'Не слушать',state:'open'},{id:'st14',text:'Не копать',state:'failed'}],
publicDesc:'Мельник просит не слушать и не копать. Платит вперёд мукой и молчанием.',secretDesc:'Под жерновом — спираль культистов и живой рот в камне.',status:'cancelled',issued:false,secretHidden:true},
{id:'s7',kind:'side',scope:'common',charIds:[],img:null,title:'Ночной дозор у ворот',giver:'Стражник Хальв',country:'Вестмарш',city:'Гринхольм',
tasks:[{id:'st15',text:'Простоять смену',state:'done'},{id:'st16',text:'Не уснуть',state:'failed'}],
publicDesc:'Стража удвоена, но людей не хватает. Хальв предлагает 5 зм за ночь у ворот.',secretDesc:'Хальв спит сам и подкладывает в журнал чужие подписи.',status:'failed',issued:true,secretHidden:true},
{id:'s8',kind:'side',scope:'common',charIds:[],img:null,title:'Проводить караван до Вестмарша',giver:'Купец Гельм',country:'Вестмарш',city:'Вестмарш',
tasks:[{id:'st17',text:'Дойти до тракта',state:'done'},{id:'st18',text:'Отбить ночной налёт',state:'done'},{id:'st19',text:'Сдать груз',state:'done'}],
publicDesc:'Караван дошёл. Оплата получена и поделена: 40 зм на отряд.',secretDesc:'Гельм возил не соль, а колокольную бронзу.',status:'done',issued:true,secretHidden:true}],
progress:{main:{name:'Снять проклятие Чёрного Кургана',real:62,shown:45}}};
/* ---- карты и сцены ---- */
function presetMap(kind,cols=15,rows=9){
cols=clamp(cols|0,8,26);rows=clamp(rows|0,6,18);const g=[];
for(let y=0;y<rows;y++){let r='';
for(let x=0;x<cols;x++){
const border=x===0||y===0||x===cols-1||y===rows-1;let ch=border?'#':'.';
if(!border){
if(kind==='crypt'){if((x===3||x===cols-4)&&(y===2||y===rows-4))ch='p';if(y===Math.floor(rows/2)&&x===Math.floor(cols/2))ch='r';if(y===1&&x===Math.floor(cols/2))ch='a'}
else if(kind==='tavern'){if(y===2&&x>=2&&x<=cols-5)ch='p';if((x===3||x===cols-4)&&y===rows-3)ch='p';if(y===rows-2&&x===Math.floor(cols/2))ch='r'}
else if(kind==='clearing'){if((x*7+y*5)%17===0)ch='p';if((x*3+y*7)%23===0)ch='r'}
else if(kind==='bridge'){if(y>=Math.floor(rows/2)-1&&y<=Math.floor(rows/2)&&x>2&&x<cols-3)ch='~';if(x===Math.floor(cols/2)&&(y===Math.floor(rows/2)-1||y===Math.floor(rows/2)))ch='.'}
}
r+=ch}
g.push(r)}
if(kind==='crypt'){const y=rows-1,mid=Math.floor(cols/2);g[y]=g[y].slice(0,mid-1)+'...'+g[y].slice(mid+2)}
return{cols,rows,grid:g}}
function tokenFromChar(cid,id,init,x,y){const c=SEED.chars.find(o=>o.id===cid);return{id,ref:'char:'+cid,name:c.name,side:'party',x,y,hp:c.hpCur,hpMax:c.hpMax,ac:c.ac,init,speed:c.speed,moveUsed:0,act:{a:false,b:false,r:false},res:JSON.parse(JSON.stringify(c.combat.res)),abilities:JSON.parse(JSON.stringify(c.combat.abilities)),portrait:{...c.portrait}}}
function tokenFromBest(bid,id,init,x,y,name,hp){const b=SEED.bestiary.find(o=>o.id===bid);const res=[],abs=[];b.traits.forEach(t=>{if(t.cost){let ri=null;if(t.uses>0){ri=res.length;res.push({n:t.n,used:0,max:t.uses})}abs.push({n:t.n,cost:t.cost,desc:t.desc,res:ri})}});return{id,ref:'best:'+bid,name:name||b.name,side:'foe',x,y,hp:hp??b.hpCur,hpMax:b.hpMax,ac:b.ac,init,speed:b.speed,moveUsed:0,act:{a:false,b:false,r:false},res,abilities:abs,portrait:{...b.portrait}}}
function makeScene(name,kind,cols,rows){return{id:uid('sc'),name,map:presetMap(kind,cols,rows),tokens:[],order:[],turnIndex:0,round:1,over:null,started:false,log:[{t:'Сцена подготовлена. Расставьте участников и начните бой.',c:'lg-move'}]}}
function seedScenes(){
const s1={id:'sc1',name:'Склеп под курганом',map:presetMap('crypt',15,9),started:true,round:2,turnIndex:1,over:null,
tokens:[tokenFromChar('c3','k1',19,5,6),tokenFromBest('b1','k2',17,7,2,'Страж Кургана',117),tokenFromChar('c2','k3',15,7,5),tokenFromBest('b2','k4',14,5,3,'Волк-скелет А',17),tokenFromChar('c1','k5',12,9,6),tokenFromBest('b2','k6',11,9,3,'Волк-скелет Б',26),tokenFromChar('c4','k7',9,7,6),tokenFromBest('b3','k8',7,8,1,'Культист Кургана',33)],
log:[{t:'— Раунд 2 —',c:'lg-round'},{t:'Лиэль · Короткий лук → Волк-скелет А: d20 13+7=20 ✓ · 1d6+4 = 9 урона',c:'lg-hit'},{t:'Ход: Страж Кургана',c:'lg-turn'}]};
s1.tokens[1].res[1].used=1;s1.order=s1.tokens.map(t=>t.id);
const s2=makeScene('Двор таверны «Пьяный Грифон»','tavern',13,8);
s2.tokens=[tokenFromBest('b3','t1',15,3,4,'Культист-наёмник А',33),tokenFromBest('b3','t2',12,9,4,'Культист-наёмник Б',33),tokenFromBest('b6','t3',8,6,5,'Трактирщик Гримм',9)];
s2.tokens[2].side='party';s2.order=s2.tokens.map(t=>t.id);
s2.log=[{t:'Заготовка: два наёмника у ворот, Гримм за стойкой. Бой ещё не начат.',c:'lg-move'}];
const s3=makeScene('Мост через топь','bridge',16,10);
s3.tokens=[tokenFromBest('b4','u1',13,8,4,'Болотный тролль',84)];s3.order=s3.tokens.map(t=>t.id);
s3.log=[{t:'Заготовка: тролль держит мост. Добавьте отряд, когда будете готовы.',c:'lg-move'}];
return[s1,s2,s3]}
SEED.scenes=seedScenes();SEED.combat=SEED.scenes[0];
/* ---- глубокое восстановление состояния ---- */
const num=(v,d)=>{v=+v;return Number.isFinite(v)?v:d};
const arr=v=>Array.isArray(v)?v:[];
const fixRes=r=>({n:String(r&&r.n||'Ресурс'),used:Math.max(0,num(r&&r.used,0)),max:Math.max(1,num(r&&r.max,1))});
const fixAb=a=>({n:String(a&&a.n||'Способность'),cost:['a','b','r','f'].includes(a&&a.cost)?a.cost:'a',desc:String(a&&a.desc||''),dmg:a&&a.dmg?String(a.dmg):undefined,heal:a&&a.heal?String(a.heal):undefined,self:!!(a&&a.self),grant:a&&a.grant?String(a.grant):undefined,res:a&&a.res!=null?num(a.res,null):null});
function repairState(p){
try{
if(!p||typeof p!=='object')return null;
if(!Array.isArray(p.chars)||!p.chars.length||!Array.isArray(p.rooms)||!p.rooms.length||!Array.isArray(p.bestiary)||!p.bestiary.length||!Array.isArray(p.shops)||!Array.isArray(p.quests)||!Array.isArray(p.factions))return null;
p.v=V;
p.screen=['rooms','chars','best','shop','events','quests','factions','void','player','combat'].includes(p.screen)?p.screen:'rooms';
p.playerScreen=['sheet','quests','combat','factions','shop'].includes(p.playerScreen)?p.playerScreen:'combat';
p.diceLog=arr(p.diceLog);
p.rooms.forEach(r=>{r.id=r.id||uid('r');r.name=String(r.name||'Комната');r.system=String(r.system||'D&D 5e');r.players=clamp(num(r.players,4),1,8);r.note=String(r.note||'');r.status=r.status==='pause'?'pause':'active'});
p.chars.forEach(c=>{
c.id=c.id||uid('c');c.name=String(c.name||'Без имени');
c.portrait=c.portrait&&typeof c.portrait==='object'?c.portrait:{icon:'user'};c.portrait.icon=String(c.portrait.icon||'user');
c.abilities=Object.assign({str:10,dex:10,con:10,int:10,wis:10,cha:10},c.abilities&&typeof c.abilities==='object'?c.abilities:{});
AB.forEach(a=>c.abilities[a.id]=clamp(num(c.abilities[a.id],10),1,30));
['saveProfs','skillProfs','expertise','inventory'].forEach(k=>c[k]=arr(c[k]).map(String));
c.attacks=arr(c.attacks).map(a=>({name:String(a&&a.name||'Атака'),bonus:String(a&&a.bonus||'+0'),dmg:String(a&&a.dmg||'1d6'),note:String(a&&a.note||''),kind:a&&a.kind==='save'?'save':undefined}));
c.att=arr(c.att);while(c.att.length<3)c.att.push({on:false,name:''});c.att=c.att.slice(0,3).map(a=>({on:!!(a&&a.on),name:String(a&&a.name||'')}));
c.deathS=Object.assign({s:0,f:0},c.deathS&&typeof c.deathS==='object'?c.deathS:{});c.deathS.s=clamp(num(c.deathS.s,0),0,3);c.deathS.f=clamp(num(c.deathS.f,0),0,3);
c.coins=Object.assign({cp:0,sp:0,gp:0,ep:0,pp:0},c.coins&&typeof c.coins==='object'?c.coins:{});
Object.keys(c.coins).forEach(k=>c.coins[k]=Math.max(0,num(c.coins[k],0)));
c.spells=c.spells&&typeof c.spells==='object'?c.spells:{ability:'',slots:[],list:[]};
c.spells.ability=AB.some(a=>a.id===c.spells.ability)?c.spells.ability:'';
c.spells.slots=arr(c.spells.slots).map(v=>Math.max(0,num(v,0)));while(c.spells.slots.length<9)c.spells.slots.push(0);
c.spells.list=arr(c.spells.list).map(s=>({lvl:s&&s.lvl===''?'':num(s&&s.lvl,''),name:String(s&&s.name||''),time:String(s&&s.time||''),range:String(s&&s.range||''),k:!!(s&&s.k),r:!!(s&&s.r),m:!!(s&&s.m),note:String(s&&s.note||'')}));
c.combat=c.combat&&typeof c.combat==='object'?c.combat:{res:[],abilities:[]};
c.combat.res=arr(c.combat.res).map(fixRes);c.combat.abilities=arr(c.combat.abilities).map(fixAb);
c.level=clamp(num(c.level,1),1,20);c.prof=clamp(num(c.prof,2),0,10);
c.hpMax=Math.max(1,num(c.hpMax,10));c.hpCur=clamp(num(c.hpCur,c.hpMax),0,c.hpMax);c.hpTemp=Math.max(0,num(c.hpTemp,0));
c.ac=Math.max(0,num(c.ac,10));c.speed=Math.max(0,num(c.speed,30));c.init=num(c.init,0);c.exh=clamp(num(c.exh,0),0,6);
c.xp=Math.max(0,num(c.xp,0));c.dicenow=Math.max(0,num(c.dicenow,0));c.diemax=Math.max(0,num(c.diemax,0));
c.shield=!!c.shield;c.inspiration=!!c.inspiration;
['race','cls','subclass','background','features','traits','ideals','bonds','flaws','equipment','languages','conditions','goals','look','bio','notes','atkText','hitDice'].forEach(k=>c[k]=String(c[k]??''));
c.die=['d6','d8','d10','d12'].includes(c.die)?c.die:'d8';
c.size=['tiny','small','medium','large','huge'].includes(c.size)?c.size:'medium';
c.align=ALIGN.includes(c.align)?c.align:ALIGN[4];
});
p.bestiary.forEach(b=>{
b.id=b.id||uid('b');b.name=String(b.name||'Без имени');b.kind=b.kind==='НПС'?'НПС':'Существо';
b.type=String(b.type||'Существо');b.cr=String(b.cr??'1');
b.portrait=b.portrait&&typeof b.portrait==='object'?b.portrait:{icon:'skull'};b.portrait.icon=String(b.portrait.icon||'skull');
b.abilities=Object.assign({str:10,dex:10,con:10,int:10,wis:10,cha:10},b.abilities&&typeof b.abilities==='object'?b.abilities:{});
AB.forEach(a=>b.abilities[a.id]=clamp(num(b.abilities[a.id],10),1,30));
b.hpMax=Math.max(1,num(b.hpMax,10));b.hpCur=clamp(num(b.hpCur,b.hpMax),0,b.hpMax);b.ac=Math.max(1,num(b.ac,10));b.speed=Math.max(0,num(b.speed,30));
b.attacks=arr(b.attacks).map(a=>({name:String(a&&a.name||'Атака'),bonus:String(a&&a.bonus||'+0'),dmg:String(a&&a.dmg||'1d6')}));
b.traits=arr(b.traits).map(t=>({n:String(t&&t.n||'Особенность'),desc:String(t&&t.desc||''),cost:['','a','b','r'].includes(t&&t.cost)?t.cost:'',uses:clamp(num(t&&t.uses,0),0,9)}));
b.fullDesc=String(b.fullDesc||'');b.publicDesc=String(b.publicDesc||'');delete b.open;
});
p.shops.forEach(s=>{s.id=s.id||uid('t');s.name=String(s.name||'Лавка');s.icon=String(s.icon||'box');
s.items=arr(s.items).map(i=>{const total=Math.max(0,Math.round(num(i&&i.total,0)));return{id:i&&i.id||uid('i'),name:String(i&&i.name||'Товар'),desc:String(i&&i.desc||''),price:Math.max(0,num(i&&i.price,0)),total,avail:clamp(Math.round(num(i&&i.avail,0)),0,total),icon:String(i&&i.icon||'box'),img:i&&i.img||null}})});
p.events=p.events&&typeof p.events==='object'?p.events:{cats:[],list:[],last:null};
p.events.cats=arr(p.events.cats).map(c=>({id:String(c&&c.id||uid('cat')),name:String(c&&c.name||'Категория'),icon:String(c&&c.icon||'spark')}));
if(!p.events.cats.length)p.events.cats=[{id:'road',name:'Дорога',icon:'wind'},{id:'town',name:'Город',icon:'home'}];
p.events.list=arr(p.events.list).map(e=>({id:e&&e.id||uid('e'),cat:p.events.cats.some(c=>c.id===(e&&e.cat))?e.cat:p.events.cats[0].id,title:String(e&&e.title||'Событие'),desc:String(e&&e.desc||''),img:e&&e.img||null}));
if(!p.events.last||!p.events.list.some(e=>e.id===p.events.last.evId))p.events.last=null;
p.quests.forEach(q=>{
q.id=q.id||uid('q');q.title=String(q.title||'Квест');q.kind=q.kind==='main'?'main':'side';
q.scope=q.scope==='personal'?'personal':'common';
q.charIds=arr(q.charIds).filter(id=>p.chars.some(c=>c.id===id));
if(q.scope==='personal'&&!q.charIds.length)q.charIds=[p.chars[0].id];
q.tasks=arr(q.tasks).map(t=>({id:t&&t.id||uid('t'),text:String(t&&t.text||'Задание'),state:['open','done','failed'].includes(t&&t.state)?t.state:'open'}));
q.status=['active','done','failed','cancelled'].includes(q.status)?q.status:'active';
q.issued=!!q.issued;q.secretHidden=q.secretHidden!==false;
['giver','country','city','publicDesc','secretDesc'].forEach(k=>q[k]=String(q[k]||''));
});
p.factions.forEach(f=>{f.id=f.id||uid('f');f.name=String(f.name||'Фракция');f.known=!!f.known;
['country','city','goals','info'].forEach(k=>f[k]=String(f[k]||''));
f.members=arr(f.members).filter(m=>m&&p.bestiary.some(b=>b.id===m.npc)).map(m=>({npc:m.npc,open:!!m.open}))});
p.void=p.void&&typeof p.void==='object'?p.void:{pool:[],ent:{}};
p.void.pool=arr(p.void.pool).map(v=>({id:v&&v.id||uid('v'),title:String(v&&v.title||'Побочка'),desc:String(v&&v.desc||'')}));
p.void.ent=p.void.ent&&typeof p.void.ent==='object'?p.void.ent:{};
Object.keys(p.void.ent).forEach(k=>{const e=p.void.ent[k]||{};p.void.ent[k]={pct:clamp(num(e.pct,0),0,100),quests:arr(e.quests).filter(id=>p.void.pool.some(v=>v.id===id))}});
p.progress=p.progress&&typeof p.progress==='object'?p.progress:{main:{}};
p.progress.main=p.progress.main&&typeof p.progress.main==='object'?p.progress.main:{};
p.progress.main.name=String(p.progress.main.name||'Кампания');
p.progress.main.real=clamp(num(p.progress.main.real,0),0,100);p.progress.main.shown=clamp(num(p.progress.main.shown,0),0,100);
if(!Array.isArray(p.scenes)||!p.scenes.length){
const c=p.combat&&typeof p.combat==='object'?p.combat:null;
p.scenes=c&&Array.isArray(c.tokens)?[Object.assign({id:'sc1',name:'Склеп под курганом',started:true},c)]:seedScenes();
}
p.scenes.forEach(s=>{
s.id=s.id||uid('sc');s.name=String(s.name||'Сцена');
if(!s.map||typeof s.map!=='object')s.map=presetMap('crypt',15,9);
s.map.cols=clamp(num(s.map.cols,15),8,26);s.map.rows=clamp(num(s.map.rows,9),6,18);
if(!Array.isArray(s.map.grid))s.map.grid=presetMap('crypt',s.map.cols,s.map.rows).grid;
s.tokens=arr(s.tokens).forEach?arr(s.tokens):[];
s.tokens=arr(s.tokens).map(t=>{
t=t&&typeof t==='object'?t:{};
t.id=t.id||uid('k');t.ref=String(t.ref||'');
const[kind,rid]=t.ref.split(':');
const ok=kind==='char'?p.chars.some(c=>c.id===rid):kind==='best'?p.bestiary.some(b=>b.id===rid):false;
if(!ok)t.ref='best:'+p.bestiary[0].id;
t.name=String(t.name||'Фишка');t.side=t.side==='party'?'party':'foe';
t.x=clamp(num(t.x,1),0,s.map.cols-1);t.y=clamp(num(t.y,1),0,s.map.rows-1);
t.hpMax=Math.max(1,num(t.hpMax,10));t.hp=clamp(num(t.hp,t.hpMax),0,t.hpMax);
t.ac=Math.max(0,num(t.ac,10));t.init=num(t.init,10);t.speed=Math.max(0,num(t.speed,30));t.moveUsed=Math.max(0,num(t.moveUsed,0));
t.act=Object.assign({a:false,b:false,r:false},t.act&&typeof t.act==='object'?t.act:{});
t.res=arr(t.res).map(fixRes);t.abilities=arr(t.abilities).map(fixAb);
t.portrait=t.portrait&&typeof t.portrait==='object'?t.portrait:{icon:'user'};
return t});
s.order=arr(s.order).filter(id=>s.tokens.some(t=>t.id===id));
s.tokens.forEach(t=>{if(!s.order.includes(t.id))s.order.push(t.id)});
s.turnIndex=clamp(num(s.turnIndex,0),0,Math.max(0,s.order.length-1));
s.round=Math.max(1,num(s.round,1));s.started=!!s.started;
s.over=['win','lose'].includes(s.over)?s.over:null;
s.log=arr(s.log).map(l=>({t:String(l&&l.t||''),c:String(l&&l.c||'')}));
});
p.activeScene=p.scenes.some(s=>s.id===p.activeScene)?p.activeScene:p.scenes[0].id;
p.activeRoom=p.rooms.some(r=>r.id===p.activeRoom)?p.activeRoom:p.rooms[0].id;
if(p.session&&typeof p.session==='object'){
if(p.session.role==='player')p.session={role:'player',charId:p.chars.some(c=>c.id===p.session.charId)?p.session.charId:p.chars[0].id};
else if(p.session.role==='master')p.session={role:'master',charId:null};
else p.session=null;
}else p.session=null;
return p;
}catch(e){return null}}
function loadState(){
const keys=[KEY,'dms-gm-v11','dms-gm-v10','dms-gm-v9','dms-gm-v8'];
for(const k of keys){let p=null;try{p=JSON.parse(localStorage.getItem(k))}catch(e){}
const r=repairState(p);if(r)return r}
return repairState(JSON.parse(JSON.stringify(SEED)))}
let state=loadState();
state.combat=state.scenes.find(s=>s.id===state.activeScene)||state.scenes[0];state.activeScene=state.combat.id;
let saveT;function save(){clearTimeout(saveT);const hint=$('#saveHint');if(hint)hint.textContent='Сохранение…';saveT=setTimeout(()=>{try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}if(hint)hint.textContent='Сохранено'},350)}
const UI={selected:null,target:null,bestId:null,progressChar:'c1',shopTpl:'t1',itemImg:null,suppressClick:0,questId:null,deleted:null,facId:null,voidEnt:'c3',poolEdit:null,pFaction:'f1',pNpc:null,buyItem:null,entryRole:null,entryRoom:null,mapEdit:false,mapBrush:'#',tmp:{}};
const charById=id=>state.chars.find(c=>c.id===id);
const bestById=id=>state.bestiary.find(b=>b.id===id);
const shopById=id=>state.shops.find(s=>s.id===id);
const facById=id=>state.factions.find(f=>f.id===id);
const tokById=id=>state.combat.tokens.find(t=>t.id===id);
const curTok=()=>state.combat.started?tokById(state.combat.order[state.combat.turnIndex]):null;
const refOf=t=>{if(!t)return null;const[k,id]=t.ref.split(':');return k==='char'?charById(id):bestById(id)};
const getAttacks=t=>{const r=refOf(t);return(r&&r.attacks)||[]};
const questById=id=>state.quests.find(q=>q.id===id);
const sideQuests=()=>state.quests.filter(q=>q.kind==='side');
const orderedQuests=k=>state.quests.filter(q=>q.kind===k).sort((a,b)=>(a.scope==='personal'?0:1)-(b.scope==='personal'?0:1));
const charNames=ids=>ids.map(i=>charById(i)?.name.split(' ')[0]).filter(Boolean).join(', ');
const isPlayer=()=>state.session?.role==='player';
const inSession=()=>!!state.session;
const myChar=()=>charById(state.session?.charId)||state.chars[0];
const myTok=()=>state.combat.tokens.find(t=>t.ref==='char:'+myChar().id);
function voidEnt(id){let e=state.void.ent[id];if(!e){e={pct:0,quests:[]};state.void.ent[id]=e}
if(typeof e.pct!=='number')e.pct=0;if(!Array.isArray(e.quests))e.quests=[];return e}
const voidPct=id=>voidEnt(id).pct;
const M=()=>state.combat.map;
function normalizeMap(){const m=M();m.cols=clamp(m.cols|0,8,26);m.rows=clamp(m.rows|0,6,18);
if(!Array.isArray(m.grid))m.grid=[];while(m.grid.length<m.rows)m.grid.push('');m.grid.length=m.rows;
m.grid=m.grid.map(r=>{r=String(r||'');if(r.length<m.cols)r=r.padEnd(m.cols,'.');return r.slice(0,m.cols)})}
function cellAt(x,y){const g=M().grid;return(g[y]&&g[y][x])||'#'}
function setCell(x,y,ch){const m=M();let row=String(m.grid[y]||'');if(row.length<m.cols)row=row.padEnd(m.cols,'.');row=row.slice(0,m.cols);m.grid[y]=row.slice(0,x)+ch+row.slice(x+1)}
function cellClass(ch,x,y){return`cell ${(x+y)%2?'alt':''} ${ch==='#'||ch==='p'?'wall':ch==='~'?'water':ch==='r'?'rune':ch==='a'?'altar':''}`}
const blocked=ch=>ch==='#'||ch==='p'||ch==='~';
UI.selected=state.combat.order[state.combat.turnIndex]||state.combat.tokens[0]?.id||null;
UI.questId=state.quests[0]?.id||null;UI.facId=state.factions[0]?.id||null;
if(!charById(UI.voidEnt))UI.voidEnt=state.chars[0].id;
if(!shopById(UI.shopTpl))UI.shopTpl=state.shops[0]?.id||null;
normalizeMap();
/* ================= toast / modal ================= */
let toastTimer;
function toast(text,kind='',action){const t=$('#toast');t.className='toast show '+kind;
t.innerHTML=`<span>${text}</span>`+(action?`<button data-act="${action.act}">${h(action.label)}</button>`:'');
clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),action?6000:2400)}
function openModal({title,size=640,body,footer=''}){
$('#modal-root').innerHTML=`<div class="scrim" data-act="modal-close"></div>
<div class="modal" role="dialog" aria-modal="true" aria-label="${h(title)}"><div class="modal-card" style="--mw:${size}px">
<div class="modal-head"><h2>${h(title)}</h2><button class="modal-close" data-act="modal-close" aria-label="Закрыть">×</button></div>
<div class="modal-body">${body}</div>${footer?`<div class="modal-foot">${footer}</div>`:''}</div></div>`;
document.body.classList.add('modal-open');
const f=$('[autofocus]',$('#modal-root'))||$('.modal-body input,.modal-body select',$('#modal-root'));if(f){f.focus();if(f.select)f.select()}}
function closeModal(){if(!$('#modal-root').innerHTML)return;$('#modal-root').innerHTML='';document.body.classList.remove('modal-open');UI.bestId=null;render()}
function openEntry(roomId){
UI.entryRoom=roomId;UI.entryRole=state.session?.role||null;
const room=state.rooms.find(r=>r.id===roomId);
openModal({title:`Вход — ${room?room.name:'комната'}`,size:560,
body:`<p class="muted" style="font-size:11px;margin-bottom:10px">Кто вы за этим столом? Мастер видит и редактирует всё. Игрок — только свой лист, но играет в бою, видит квесты, лавку и открытые фракции.</p>
<div class="entry-roles">
<button type="button" class="entry-role ${UI.entryRole==='master'?'on':''}" data-act="entry-role" data-role="master"><b>${ic('d20')} Мастер</b><span>Сцены боя, бестиарий, квесты, фракции, пустота, лавка — полное управление.</span></button>
<button type="button" class="entry-role ${UI.entryRole==='player'?'on':''}" data-act="entry-role" data-role="player"><b>${ic('user')} Игрок</b><span>Свой лист, свои квесты, бой за своего персонажа, покупки и открытые сведения.</span></button>
</div>
<form data-form="entry" id="form-entry">
<div id="entryChars" style="display:${UI.entryRole==='player'?'':'none'}">
<span class="lbl" style="margin-bottom:6px">Какой именно персонаж ваш?</span>
<div class="char-pick">${state.chars.map(c=>`<label>${ava(c.portrait.icon,'',c.img)}<input type="radio" name="char" value="${c.id}" ${state.session?.charId===c.id?'checked':''}><span>${h(c.name)}<br><span class="muted" style="font-size:9px">${h(c.race)} · ${h(c.cls)} ${c.level}</span></span></label>`).join('')}</div>
</div>
</form>`,
footer:`<button class="tbtn" data-act="modal-close">Отмена</button><button class="tbtn primary" type="submit" form="form-entry">${ic('door')} Войти в комнату</button>`});
}
/* ================= лист персонажа ================= */
function ensureSpells(c){while(c.spells.list.length<12)c.spells.list.push({lvl:'',name:'',time:'',range:'',k:false,r:false,m:false,note:''});while(c.spells.slots.length<9)c.spells.slots.push(0)}
function abilityBlock(c,a){
const rows=`<div class="skill-row save"><input type="checkbox" data-save="${a.id}" data-char="${c.id}" ${c.saveProfs.includes(a.id)?'checked':''}><span class="b" data-der="save-${a.id}">+0</span><span class="nm">Спасбросок</span></div>`+
a.skills.map(s=>{const pr=c.skillProfs.includes(s),ex=c.expertise.includes(s);
return`<div class="skill-row"><input type="checkbox" data-skill="${h(s)}" data-char="${c.id}" class="${ex?'expertise':''}" ${pr||ex?'checked':''}><span class="b" data-der="skill-${h(s)}">+0</span><span class="nm">${s}</span></div>`}).join('');
return`<div class="blk ability"><span class="lbl">${a.n}</span>
<div class="ab-row"><button class="mod" data-act="roll-ab" data-char="${c.id}" data-ab="${a.id}" data-der="mod-${a.id}" title="Бросок d20">+0</button><input class="inp score" type="number" min="1" max="30" data-bind="chars.${c.id}.abilities.${a.id}" data-type="num" value="${c.abilities[a.id]}"></div>
<div class="ab-labels"><span class="lbl">модификатор</span><span class="lbl">значение</span></div>${rows}</div>`}
function sheetHTML(c){
ensureSpells(c);
const col1=AB.filter(a=>a.col===1).map(a=>abilityBlock(c,a)).join('');
const col2=AB.filter(a=>a.col===2).map(a=>abilityBlock(c,a)).join('');
const weapons=c.attacks.map((a,i)=>`<tr><td><input data-bind="chars.${c.id}.attacks.${i}.name" value="${h(a.name)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.bonus" value="${h(a.bonus)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.dmg" value="${h(a.dmg)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.note" value="${h(a.note||'')}"></td><td class="del"><button data-act="atk-del" data-id="${c.id}" data-i="${i}" title="Удалить">×</button></td></tr>`).join('');
const spells=c.spells.list.map((s,i)=>`<tr><td><input type="number" min="0" max="9" data-bind="chars.${c.id}.spells.list.${i}.lvl" data-type="num" value="${s.lvl===''?'':s.lvl}"></td><td><input data-bind="chars.${c.id}.spells.list.${i}.name" value="${h(s.name)}"></td><td><input data-bind="chars.${c.id}.spells.list.${i}.time" value="${h(s.time)}"></td><td><input data-bind="chars.${c.id}.spells.list.${i}.range" value="${h(s.range)}"></td><td class="check"><input type="checkbox" data-bind="chars.${c.id}.spells.list.${i}.k" data-type="bool" ${s.k?'checked':''}></td><td class="check"><input type="checkbox" data-bind="chars.${c.id}.spells.list.${i}.r" data-type="bool" ${s.r?'checked':''}></td><td class="check"><input type="checkbox" data-bind="chars.${c.id}.spells.list.${i}.m" data-type="bool" ${s.m?'checked':''}></td><td><input data-bind="chars.${c.id}.spells.list.${i}.note" value="${h(s.note)}"></td></tr>`).join('');
const slots=c.spells.slots.map((v,i)=>`<td><input class="inp" type="number" min="0" data-bind="chars.${c.id}.spells.slots.${i}" data-type="num" value="${v}"></td>`).join('');
const tb=(k,t)=>`<div class="blk textblock"><span class="lbl">${t}</span><textarea data-bind="chars.${c.id}.${k}" spellcheck="false">${h(c[k])}</textarea></div>`;
return`<div class="sheet" data-sheet="${c.id}" style="margin:0">
<div class="sheet-top">
<div class="blk main-info">
<label><input class="inp" data-bind="chars.${c.id}.name" autocomplete="off"><span class="lbl">Имя персонажа</span></label>
<div class="row2"><label><input class="inp" data-bind="chars.${c.id}.background"><span class="lbl">Предыстория</span></label><label><input class="inp" data-bind="chars.${c.id}.cls"><span class="lbl">Класс</span></label></div>
<div class="row2"><label><input class="inp" data-bind="chars.${c.id}.race"><span class="lbl">Вид</span></label><label><input class="inp" data-bind="chars.${c.id}.subclass"><span class="lbl">Подкласс</span></label></div>
</div>
<div class="level-box"><div class="level-circle">
<input type="number" min="1" max="20" data-bind="chars.${c.id}.level" data-type="num" value="${c.level}"><span class="lbl">Уровень</span>
<input class="xp" type="number" min="0" data-bind="chars.${c.id}.xp" data-type="num" value="${c.xp}"><span class="lbl">Опыт</span></div></div>
<div class="ac-shield"><svg viewBox="0 0 96 114" aria-hidden="true"><path d="M2 2H94V70L48 112L2 70Z"/></svg>
<span class="lbl shield-label">Класс защиты</span>
<input class="ac" type="number" min="0" data-bind="chars.${c.id}.ac" data-type="num" value="${c.ac}" data-ac>
<label class="shield-check"><input type="checkbox" data-bind="chars.${c.id}.shield" data-type="bool" ${c.shield?'checked':''}>Щит</label></div>
<div class="blk vitality">
<div><div class="vcap">Хиты</div><div class="hp-grid">
<label><input class="inp" type="number" min="0" data-bind="chars.${c.id}.hpCur" data-type="num" value="${c.hpCur}"><span class="lbl">Тек.</span></label>
<label><input class="inp" type="number" min="0" data-bind="chars.${c.id}.hpTemp" data-type="num" value="${c.hpTemp}"><span class="lbl">Врем.</span></label>
<label><input class="inp" type="number" min="0" data-bind="chars.${c.id}.hpMax" data-type="num" value="${c.hpMax}"><span class="lbl">Макс.</span></label></div></div>
<div><div class="vcap">Кости хитов</div><div class="dice">
<input class="inp" type="number" min="0" data-bind="chars.${c.id}.dicenow" data-type="num" value="${c.dicenow}"><span>/</span><input class="inp" type="number" min="0" data-bind="chars.${c.id}.diemax" data-type="num" value="${c.diemax}"></div>
<div class="dice-hint">Текущие / максимум</div>
<select data-bind="chars.${c.id}.die">${['d6','d8','d10','d12'].map(d=>`<option ${c.die===d?'selected':''}>${d}</option>`).join('')}</select></div>
<div><div class="vcap">Спасброски от смерти</div>
<div class="death-row">${[0,1,2].map(i=>`<input class="diamond" type="checkbox" data-act="death" data-id="${c.id}" data-kind="s" data-i="${i}" ${c.deathS.s>i?'checked':''}>`).join('')}<span class="lbl">Успехи</span></div>
<div class="death-row">${[0,1,2].map(i=>`<input class="diamond fail" type="checkbox" data-act="death" data-id="${c.id}" data-kind="f" data-i="${i}" ${c.deathS.f>i?'checked':''}>`).join('')}<span class="lbl">Провалы</span></div></div>
</div>
</div>
<div class="logo-strip">Dungeon Master Short</div>
<div class="page1-main">
<div class="col">
<div class="abilities-cols">
<div class="ab-col"><div class="blk prof-bonus"><span class="lbl">Бонус владения</span><input class="inp" data-bind="chars.${c.id}.prof" data-type="num" value="${c.prof}"></div>${col1}
<div class="blk exh ${c.exh>=6?'dead':''}" data-exhbox><span class="lbl" data-der="exhlabel">Истощение ${c.exh}/6</span><div class="exh-row">${[0,1,2,3,4,5].map(i=>`<input type="checkbox" data-exh="${i}" data-char="${c.id}" ${c.exh>i?'checked':''}>`).join('')}</div></div>
<div class="blk exh"><span class="lbl">Героическое вдохновение</span><div class="exh-row"><input type="checkbox" data-bind="chars.${c.id}.inspiration" data-type="bool" ${c.inspiration?'checked':''}></div></div>
</div>
<div class="ab-col">${col2}</div>
</div>
<div class="blk profs"><span class="lbl">Владение снаряжением и умения</span>
<div class="prof-grid"><div><span class="lbl">Доспехи</span>
${[['a1','Лёгкие'],['a2','Средние'],['a3','Тяжёлые'],['a4','Щит']].map(x=>`<label class="prof-item"><input type="checkbox" data-bind="chars.${c.id}.prof${x[0]}" data-type="bool" ${c['prof'+x[0]]?'checked':''}>${x[1]}</label>`).join('')}</div>
<div><span class="lbl">Оружие</span>
${[['w1','Простое'],['w2','Воинское'],['w3','Другое']].map(x=>`<label class="prof-item"><input type="checkbox" data-bind="chars.${c.id}.prof${x[0]}" data-type="bool" ${c['prof'+x[0]]?'checked':''}>${x[1]}</label>`).join('')}</div></div>
<span class="lbl">Владение инструментами и языками</span>
<textarea data-bind="chars.${c.id}.languages" spellcheck="false">${h(c.languages)}</textarea></div>
</div>
<div class="col">
<div class="mini-grid">
<div class="blk"><span class="lbl">Инициатива</span><input type="number" data-bind="chars.${c.id}.init" data-type="num" value="${c.init}"></div>
<div class="blk"><span class="lbl">Скорость</span><input type="number" min="0" data-bind="chars.${c.id}.speed" data-type="num" value="${c.speed}"></div>
<div class="blk"><span class="lbl">П. Восприятие</span><input data-der="passive" readonly tabindex="-1" value="10"></div>
<div class="blk"><span class="lbl">Состояния</span><input class="small" data-bind="chars.${c.id}.conditions" value="${h(c.conditions)}"></div>
</div>
<div class="blk"><span class="lbl">Оружие и боевые заговоры</span>
<div class="tbl-scroll weapons-wrap" style="margin-top:6px"><table class="tbl weapons"><thead><tr><th>Название</th><th>Бонус / Сложность</th><th>Урон / Вид</th><th>Заметки</th><th></th></tr></thead><tbody data-atklist>${weapons}</tbody></table></div>
<button class="tbtn sm" data-act="atk-add" data-id="${c.id}" style="margin-top:6px">${ic('plus')} строка</button></div>
<div class="blk textblock feature-box"><span class="lbl">Умения и способности</span><textarea data-bind="chars.${c.id}.features" spellcheck="false">${h(c.features)}</textarea></div>
<div class="two-col">${tb('atkText','Атаки и заклинания')}${tb('traits','Черты')}</div>
</div>
</div>
<div class="page2" style="margin-top:12px">
<div class="col">
<div class="blk portrait"><span class="lbl">Портрет · клик по рамке, чтобы загрузить</span>
<label class="avatar-box" data-portrait-box="${c.id}" title="Загрузить портрет">${c.img?`<img src="${c.img}" alt="">`:`<span>${ic('upload')}Загрузите изображение</span>`}<input type="file" accept="image/*" data-portrait="${c.id}" style="display:none"></label></div>
${tb('goals','Цели и задачи')}
</div>
<div class="col">${tb('ideals','Идеалы')}${tb('bonds','Привязанности')}${tb('flaws','Слабости')}</div>
</div>
<div class="notes-grid" style="margin-top:12px">
<div class="col">${tb('look','Внешность')}${tb('bio','Предыстория и личные качества')}</div>
<div class="col">${tb('equipment','Снаряжение')}${tb('notes','Заметки')}</div>
</div>
<div class="page4" style="margin-top:12px">
<div class="col">
<div class="blk"><span class="lbl">Заклинательная характеристика</span>
<select class="inp" data-bind="chars.${c.id}.spells.ability">
<option value="">Нет</option>${AB.map(a=>`<option value="${a.id}" ${c.spells.ability===a.id?'selected':''}>${a.n}</option>`).join('')}</select>
<div class="spell-info">
<div><div class="v" data-der="spellmod">—</div><span class="lbl">Заклинательный модификатор</span></div>
<div><div class="v" data-der="spelldc">—</div><span class="lbl">Сложность спасброска</span></div>
<div><div class="v" data-der="spellatk">—</div><span class="lbl">Бонус атаки</span></div></div></div>
<div class="blk"><span class="lbl">Ячейки заклинаний</span>
<div class="tbl-scroll" style="margin-top:6px"><table class="tbl slots"><thead><tr><th>Ур.</th>${[1,2,3,4,5,6,7,8,9].map(i=>`<th>${i}</th>`).join('')}</tr></thead><tbody><tr><td>Всего</td>${slots}</tr></tbody></table></div></div>
<div class="blk"><span class="lbl">Заговоры и подготовленные заклинания</span>
<div class="tbl-scroll" style="margin-top:6px"><table class="tbl" id="spellTable"><thead><tr><th>Ур.</th><th>Название</th><th>Время</th><th>Дистанция</th><th>К</th><th>Р</th><th>М</th><th>Заметки</th></tr></thead><tbody>${spells}</tbody></table></div></div>
</div>
<div class="col">
<div class="mini-grid">
<div class="blk"><span class="lbl">Размер</span><select data-bind="chars.${c.id}.size">${[['tiny','Крошечный'],['small','Маленький'],['medium','Средний'],['large','Большой'],['huge','Огромный']].map(s=>`<option value="${s[0]}" ${c.size===s[0]?'selected':''}>${s[1]}</option>`).join('')}</select></div>
<div class="blk"><span class="lbl">Грузоподъёмность</span><div class="val" data-der="carry">—</div></div>
<div class="blk"><span class="lbl">Прыжок в.</span><div class="val" data-der="jumph">—</div></div>
<div class="blk"><span class="lbl">Прыжок д.</span><div class="val" data-der="jumpl">—</div></div>
</div>
<div class="blk"><span class="lbl">Настройка на магические предметы</span>
${c.att.map((a,i)=>`<div class="attune-row"><input type="checkbox" data-bind="chars.${c.id}.att.${i}.on" data-type="bool" ${a.on?'checked':''}><input class="inp" data-bind="chars.${c.id}.att.${i}.name" placeholder="Предмет" value="${h(a.name)}"></div>`).join('')}</div>
<div class="blk"><span class="lbl">Монеты</span><div class="coins">
${[['cp','ММ'],['sp','СМ'],['gp','ЗМ'],['ep','ЭМ'],['pp','ПМ']].map(x=>`<label class="coin"><span class="lbl">${x[1]}</span><input class="inp" type="number" min="0" data-bind="chars.${c.id}.coins.${x[0]}" data-type="num" value="${c.coins[x[0]]}"></label>`).join('')}</div></div>
<div class="blk"><span class="lbl">Мировоззрение</span><select class="inp" data-bind="chars.${c.id}.align">${ALIGN.map(a=>`<option ${c.align===a?'selected':''}>${a}</option>`).join('')}</select></div>
<div class="blk"><span class="lbl">Инвентарь</span>${c.inventory.length?c.inventory.map((it,i)=>`<div class="inv-row"><span>${h(it)}</span>${isPlayer()?`<button class="tbtn sm danger" data-act="inv-del" data-i="${i}">×</button>`:''}</div>`).join(''):'<div class="muted" style="font-size:10px">Пусто. Покупки в лавке попадают сюда.</div>'}</div>
</div>
</div>
</div>`}
function recalcSheet(root,c){
if(!root||!c)return;
const pb=c.prof||pbOf(c.level),pen=(c.exh||0)*2;
$$('[data-der]',root).forEach(el=>{const k=el.dataset.der;
if(k.startsWith('mod-'))el.textContent=fm(mod(c.abilities[k.slice(4)]));
else if(k.startsWith('save-'))el.textContent=fm(saveTotal(c,k.slice(5))-pen);
else if(k.startsWith('skill-'))el.textContent=fm(skillTotal(c,k.slice(6))-pen);
else if(k==='passive')el.value=10+skillTotal(c,'Восприятие')-pen;
else if(k==='exhlabel')el.textContent=c.exh>=6?'Истощение 6/6 — смерть':'Истощение '+c.exh+'/6';
else if(k==='spellmod'||k==='spelldc'||k==='spellatk'){
const ab=c.spells.ability;if(!ab){el.textContent='—';return}
const m=mod(c.abilities[ab]);
el.textContent=k==='spellmod'?fm(m):k==='spelldc'?String(8+pb+m):fm(pb+m-pen);}
else if(k==='carry'){const mult={tiny:.5,small:1,medium:1,large:2,huge:4}[c.size]||1;el.textContent=Math.floor(c.abilities.str*15*mult)+' фунт.'}
else if(k==='jumph')el.textContent=Math.max(0,3+mod(c.abilities.str))+' фут.';
else if(k==='jumpl')el.textContent=Math.max(0,c.abilities.str)+' фут.';});
const box=$('[data-exhbox]',root);if(box)box.classList.toggle('dead',c.exh>=6);
const ac=$('[data-ac]',root);if(ac&&+ac.value!==c.ac)ac.value=c.ac;
}
function voidBlock(entId,editable){
const e=voidEnt(entId),v=e.pct;
const qs=e.quests.map(id=>state.void.pool.find(p=>p.id===id)).filter(Boolean);
return`<div class="blk" style="margin-top:12px"><span class="lbl" style="margin-bottom:7px">${ic('void')} Заражение пустотой</span>
<div class="voidrow">${editable?`<div class="rng" style="--p:${v}%;--c:var(--red)"><div class="rng-track"></div><div class="rng-fill"></div><div class="rng-thumb"></div><input type="range" min="0" max="100" value="${v}" data-voidpct="${entId}"></div>`:`<div class="voidbar"><i style="width:${v}%"></i></div>`}<span class="num" style="color:var(--bright);font-size:13px;text-align:right" data-vout>${v}%</span></div>
${editable?`<div class="cp-chips" style="margin-bottom:8px">${[0,25,50,75,100].map(x=>`<button class="tbtn sm" data-act="void-set" data-ent="${entId}" data-v="${x}">${x}%</button>`).join('')}</div>`:''}
<span class="lbl" style="margin:9px 0 5px">Побочки пустоты</span>
${qs.length?qs.map(q=>`<div class="voidq"><b>${h(q.title)}</b><p>${h(q.desc)}</p></div>`).join(''):'<div class="void-box" style="padding:12px">Пустота молчит… пока.</div>'}
${editable?`<span class="lbl" style="margin:9px 0 5px">Назначить побочки из пула</span>${state.void.pool.map(p=>`<label class="prof-item"><input type="checkbox" data-voidquest="${p.id}" data-ent="${entId}" ${e.quests.includes(p.id)?'checked':''}>${h(p.title)}</label>`).join('')}`:''}
</div>`}
/* ================= экраны ================= */
function scrHead(title,sub,actions=''){return`<div class="logo-strip">${title}</div><div class="scr-bar"><p class="scr-sub">${sub}</p><div class="scr-actions">${actions}</div></div>`}
function scrRooms(){
const sess=inSession();
const cards=state.rooms.map(r=>{const cur=r.id===state.activeRoom&&sess;
return`<div class="blk room ${cur?'current room-featured':''}">
<div style="display:flex;gap:6px;align-items:center"><span class="status-dot ${r.status==='pause'?'pause':''}"></span><span class="muted" style="font-size:10px">${r.status==='pause'?'На паузе':'Кампания идёт'}</span>${cur?'<span class="chip on">Текущая</span>':''}</div>
<h3>${h(r.name)}</h3><div class="note">${h(r.note)}</div>
<div class="meta"><span class="chip">${ic('d20')} ${h(r.system)}</span><span class="chip">${ic('users')} ${r.players} игр.</span><span class="chip">${ic('map')} ${state.scenes.length} сцен</span>${cur?`<span class="chip red" data-act="nav" data-screen="combat" style="cursor:pointer">${ic('swords')} ${h(state.combat.name)}</span>`:''}</div>
<div class="foot"><button class="tbtn ${cur?'primary':''}" data-act="room-enter" data-id="${r.id}">${ic('door')} ${cur?'Сменить роль / войти':'Войти в комнату'}</button>
${cur&&!isPlayer()?`<button class="tbtn" data-act="nav" data-screen="chars">${ic('users')} Отряд</button><button class="tbtn" data-act="nav" data-screen="combat">${ic('swords')} Бой</button>`:''}</div></div>`}).join('');
return`<section class="sheet">${scrHead('Зал комнат',sess?'Вы в комнате. Вход снова спросит, мастер вы или игрок и какой персонаж.':'Выберите комнату — при входе мы спросим, мастер вы или игрок (и какой именно персонаж).',sess&&!isPlayer()?`<button class="tbtn" data-act="nav" data-screen="combat">${ic('chev')} Продолжить как мастер</button>`:'')}
<div class="rooms-grid">${cards}<div class="room-new" data-act="room-create" role="button" tabindex="0"><span>${ic('plus')}Создать комнату<br><span class="muted">новая кампания ждёт мастера</span></span></div></div></section>`}
function scrChars(){
const cards=state.chars.map(c=>`<div class="blk ccard" data-act="char-open" data-id="${c.id}" role="button" tabindex="0">
<div class="ava port">${c.img?`<img src="${c.img}" alt="">`:ic(c.portrait.icon)}<div class="port-badges"><span class="chip solid">${h(c.cls)} · ${c.level} ур.</span></div></div>
<div class="body"><h3>${h(c.name)}</h3><div class="sub">${h(c.race)} · ${h(c.background)}</div>
<div class="cstats"><div class="hpwrap"><div class="hplabel"><span>ХП</span><span class="num">${c.hpCur}/${c.hpMax}</span></div>${hpBar(c.hpCur,c.hpMax)}</div><span class="chip">${ic('shield')} ${c.ac}</span></div>
<div style="margin-top:8px"><button class="tbtn sm wide" data-act="char-open" data-id="${c.id}">${ic('edit')} Лист и портрет</button></div>
</div></div>`).join('');
return`<section class="sheet">${scrHead('Отряд','Карточки персонажей. Клик или кнопка — полный лист 1 в 1 с загрузкой портрета.')}<div class="cards">${cards}</div></section>`}
function scrBest(){
const cards=state.bestiary.map(b=>`<div class="blk ccard" data-act="best-open" data-id="${b.id}" role="button" tabindex="0">
<div class="ava port">${b.img?`<img src="${b.img}" alt="">`:ic(b.portrait.icon)}<div class="port-badges"><span class="chip ${b.kind==='НПС'?'':'red'}">${h(b.kind)}</span><span class="chip solid num">CR ${h(b.cr)}</span></div></div>
<div class="body"><h3>${h(b.name)}</h3><div class="sub">${h(b.type)}</div>
<div class="cstats"><div class="hpwrap"><div class="hplabel"><span>ХП</span><span class="num">${b.hpCur}/${b.hpMax}</span></div>${hpBar(b.hpCur,b.hpMax)}</div><span class="chip">${ic('shield')} ${b.ac}</span></div>
<div style="margin-top:8px;display:flex;gap:5px"><button class="tbtn sm" style="flex:1" data-act="best-open" data-id="${b.id}">${ic('edit')} Редактировать</button><button class="tbtn sm" data-act="best-to-combat" data-id="${b.id}" title="В текущую сцену">${ic('swords')}</button></div>
</div></div>`).join('');
return`<section class="sheet">${scrHead('Бестиарий','Мобы и НПС редактируются полностью: картинка, статы, атаки, способности, описания. Кнопка с мечами добавляет существо в текущую сцену боя.',`<button class="tbtn primary" data-act="best-new">${ic('plus')} Новая карточка НПС / существа</button>`)}<div class="cards">${cards}</div></section>`}
function shopAgg(s){const av=s.items.reduce((a,i)=>a+i.avail,0),to=s.items.reduce((a,i)=>a+i.total,0),pos=s.items.filter(i=>i.avail>0).length;return`Доступно <b style="color:var(--bright)">${av}</b> из ${to} ед. · в наличии ${pos}/${s.items.length} позиций`}
function stepper(bindPath,val,min,max){return`<span class="stepper"><button type="button" data-act="step" data-d="-1">−</button><input type="number" ${bindPath?`data-bind="${bindPath}" data-type="num"`:''} value="${val}" min="${min}" max="${max}"><button type="button" data-act="step" data-d="1">+</button></span>`}
function itemRow(s,it){return`<div class="item-row ${it.avail===0?'out':''}" data-row="${it.id}">
${it.img?`<span class="thumb"><img src="${it.img}" alt=""></span>`:ava(it.icon)}
<div style="min-width:0"><div class="iname">${h(it.name)} ${it.avail===0?'<span class="stock-badge">нет в наличии</span>':''}</div><div class="idesc">${h(it.desc)}</div></div>
<div class="price-wrap"><input class="inp num" type="number" min="0" step="0.5" data-bind="shop.${s.id}.items.${it.id}.price" data-type="num" value="${it.price}"><span>зм</span></div>
<div class="qty-wrap">${stepper(`shop.${s.id}.items.${it.id}.avail`,it.avail,0,it.total)}<span class="of">из</span>${stepper(`shop.${s.id}.items.${it.id}.total`,it.total,0,999)}</div>
<span class="row-flex"><button class="tbtn sm" data-act="item-edit" data-shop="${s.id}" data-id="${it.id}" title="Редактировать товар">${ic('edit')}</button><button class="tbtn sm danger" data-act="item-del" data-shop="${s.id}" data-id="${it.id}" title="Удалить из пула">×</button></span></div>`}
function scrShop(){
const s=shopById(UI.shopTpl)||state.shops[0];
if(!s)return`<section class="sheet">${scrHead('Лавка · мастер','Пока нет ни одной лавки.')}<div class="void-box"><b>Лавок нет</b>Добавьте лавку через данные кампании.</div></section>`;
UI.shopTpl=s.id;
const tpls=state.shops.map(t=>`<button class="tpl ${t.id===s.id?'on':''}" data-act="shop-tpl" data-id="${t.id}">${ava(t.icon)}<span class="tname">${h(t.name)}</span><span class="tcount">${t.items.length}</span></button>`).join('');
return`<section class="sheet">${scrHead('Лавка · мастер','Пул товаров: количество, цена, редактирование и удаление. Покупки игроков сразу меняют пул.')}
<div class="shop-grid"><div class="blk" style="padding:0"><div class="blk-head">${ic('box')}<b>Шаблоны лавок</b></div><div class="tpl-list">${tpls}</div></div>
<div class="blk" style="padding:0"><div class="pool-head">${ava(s.icon)}<div><h3>${h(s.name)}</h3><div class="agg" id="pool-agg">${shopAgg(s)}</div></div><button class="tbtn primary" data-act="item-add">${ic('plus')} Добавить товар</button></div>
<div class="pool-rows" id="pool-rows">${s.items.map(it=>itemRow(s,it)).join('')||'<div class="void-box">Пул пуст — добавьте первый товар.</div>'}</div></div></div></section>`}
function scrEvents(){
const L=state.events.last;
const lev=L?state.events.list.find(e=>e.id===L.evId):null;
let banner;
if(!lev){state.events.last=null;banner=`<div class="blk ev-banner idle">${ic('d20')}<span>Кости молчат… Вызовите событие — по категории или вслепую.</span></div>`}
else{const cat=state.events.cats.find(c=>c.id===lev.cat)||state.events.cats[0];
banner=`<div class="blk ev-banner"><div class="ev-dice">${ic('d20')}</div><div class="ev-body"><span class="ev-mode">${L.mode==='random'?'Случайное событие':'Вызов категории'} · ${h(cat.name)}</span><h3>${h(lev.title)}</h3><p>${h(lev.desc)}</p></div></div>`}
const cats=state.events.cats.map(c=>{const evs=state.events.list.filter(e=>e.cat===c.id);
return`<div class="blk" style="padding:0"><div class="blk-head">${ic(c.icon)}<b>${h(c.name)}</b><span class="count">${evs.length}</span><button class="tbtn sm" data-act="ev-cat" data-id="${c.id}">${ic('d20')} Вызвать</button></div>
<div class="ev-list">${evs.map(e=>`<div class="ev-row ${lev&&lev.id===e.id?'ev-hit':''}">${e.img?`<span class="ev-thumb"><img src="${e.img}" alt=""></span>`:''}<span class="ev-txt"><b>${h(e.title)}</b><p>${h(e.desc)}</p></span><button class="tbtn sm" data-act="ev-edit" data-id="${e.id}" title="Редактировать событие">${ic('edit')}</button></div>`).join('')||'<div class="muted" style="font-size:10px;padding:6px 2px">Пока пусто.</div>'}</div></div>`}).join('');
return`<section class="sheet">${scrHead('Книга событий','Каждое событие можно отредактировать карандашом, вызвать по категории или вслепую.',`<button class="tbtn" data-act="ev-add">${ic('plus')} Добавить событие</button><button class="tbtn primary" data-act="ev-random">${ic('d20')} Случайное событие</button>`)}${banner}<div class="cats-grid">${cats}</div></section>`}
function questListHTML(){
const sec=(kind,label)=>{const a=orderedQuests(kind);
return`<div class="q-sec"><div class="q-sec-t">${label}<span>${a.length}</span></div>${a.map(q=>`<button class="q-item st-${q.status} ${UI.questId===q.id?'on':''}" data-act="q-select" data-id="${q.id}">
<span class="q-glyph">${q.img?`<img src="${q.img}" alt="">`:ic(qStat(q.status)[2])}</span><span class="q-info"><b>${h(q.title)}</b><span class="q-tags"><span class="chip ${q.scope==='personal'?'on':''}">${q.scope==='personal'?'Личный · '+h(charNames(q.charIds)):'Общий'}</span>${q.issued?'':'<span class="chip">не выдан</span>'}</span></span></button>`).join('')||'<div class="q-empty">Пока пусто</div>'}</div>`};
return sec('main','Основные')+sec('side','Побочные · личные выше')}
function questDetailHTML(q){
if(!q)return`<div class="blk-head">${ic('quest')}<b>Задание квеста</b></div><div class="q-detail"><div class="void-box"><b>Квест не выбран</b>Выберите квест слева или создайте новый.</div></div>`;
const st=qStat(q.status);
return`<div class="blk-head">${ic('quest')}<b>Задание квеста</b><span class="chip ${q.status==='done'?'solid':q.status==='failed'?'red':q.status==='cancelled'?'':'on'}" style="margin-left:auto">${ic(st[2])} ${st[1]}</span></div>
<div class="q-detail">
<div style="display:flex;gap:9px;align-items:flex-start">${imgPick('quests.'+q.id,q.img,54)}<input class="q-title" data-bind="quests.${q.id}.title" value="${h(q.title)}" style="flex:1"></div>
<div class="q-tags-row">
<select data-bind="quests.${q.id}.kind"><option value="main" ${q.kind==='main'?'selected':''}>Основной</option><option value="side" ${q.kind==='side'?'selected':''}>Побочный</option></select>
<select data-bind="quests.${q.id}.scope"><option value="common" ${q.scope==='common'?'selected':''}>Общий</option><option value="personal" ${q.scope==='personal'?'selected':''}>Личный</option></select>
${q.scope==='personal'?`<div class="q-chars">${state.chars.map(c=>`<button class="q-char ${q.charIds.includes(c.id)?'on':''}" data-act="q-char" data-id="${q.id}" data-char="${c.id}">${h(c.name.split(' ')[0])}</button>`).join('')}</div>`:''}
</div>
<div class="q-two">
<div class="field"><span class="lbl">Заказчик · квестодатель</span><input class="inp" data-bind="quests.${q.id}.giver" value="${h(q.giver)}"></div>
<div class="field"><span class="lbl">Страна</span><input class="inp" data-bind="quests.${q.id}.country" value="${h(q.country)}"></div>
</div>
<div class="field"><span class="lbl">Город · место выполнения</span><input class="inp" data-bind="quests.${q.id}.city" value="${h(q.city)}"></div>
<div class="q-tasks"><span class="lbl" style="margin-bottom:6px">Задания квеста · выполнить / провалить</span>
${q.tasks.map(t=>`<div class="task-item ${t.state}"><span class="task-glyph">${ic(t.state==='done'?'check':t.state==='failed'?'x':'spark')}</span>
<input class="inp" data-bind="quests.${q.id}.tasks.${t.id}.text" value="${h(t.text)}">
<button class="tbtn sm ${t.state==='done'?'on':''}" data-act="q-task" data-id="${q.id}" data-task="${t.id}" data-state="done" title="Выполнить задание">✓</button>
<button class="tbtn sm ${t.state==='failed'?'danger':''}" data-act="q-task" data-id="${q.id}" data-task="${t.id}" data-state="failed" title="Провалить задание">×</button>
<button class="tbtn sm danger" data-act="q-task-del" data-id="${q.id}" data-task="${t.id}" title="Удалить задание">${ic('trash')}</button></div>`).join('')||'<div class="q-empty">Заданий пока нет.</div>'}
<button class="tbtn sm" data-act="q-task-add" data-id="${q.id}" style="margin-top:5px">${ic('plus')} Добавить задание</button></div>
<div class="q-actions">
<button class="tbtn ${q.issued?'on':'primary'} wide" data-act="q-issue" data-id="${q.id}">${ic('send')} ${q.issued?'Выдан игрокам · отозвать':'Выдать квест игрокам'}</button>
<div class="q-act-grid">
<button class="tbtn ${q.status==='done'?'on':''}" data-act="q-status" data-id="${q.id}" data-status="done">${ic('check')} Выполнить квест</button>
<button class="tbtn ${q.status==='failed'?'on':''}" data-act="q-status" data-id="${q.id}" data-status="failed">${ic('x')} Провалить квест</button>
<button class="tbtn ${q.status==='cancelled'?'on':''}" data-act="q-status" data-id="${q.id}" data-status="cancelled">${ic('ban')} Отменить квест</button>
<button class="tbtn danger" data-act="q-del" data-id="${q.id}">${ic('trash')} Удалить квест</button>
</div></div>
</div>`}
function questPreviewHTML(q){
if(!q)return'';
if(!q.issued)return`<div class="void-box"><b>Квест не выдан</b>Игроки о нём не знают. Нажмите «Выдать квест игрокам».</div>`;
return`<div class="qpv"><h4>${h(q.title)}</h4><div class="where">${h(q.giver)} · ${h(q.country)}, ${h(q.city)}</div><p>${h(q.publicDesc)||'Открытое описание пока не написано.'}</p>
${q.tasks.length?`<div class="qpv-tasks">${q.tasks.map(t=>`<div class="qpv-task ${t.state}">${ic(t.state==='done'?'check':t.state==='failed'?'x':'spark')}<span>${h(t.text)}</span></div>`).join('')}</div>`:''}
${!q.secretHidden&&q.secretDesc?`<div class="qpv-secret"><b>Заметки мастера · открыты игрокам</b>${h(q.secretDesc)}</div>`:''}</div>`}
function questNotesHTML(q){
if(!q)return`<div class="blk-head">${ic('book')}<b>Описание квеста</b></div><div class="q-notes"><div class="q-empty">Выберите квест.</div></div>`;
return`<div class="blk-head">${ic('book')}<b>Описание квеста</b></div>
<div class="q-notes">
<div class="field"><span class="lbl">Открытое для игроков</span><textarea data-bind="quests.${q.id}.publicDesc" spellcheck="false">${h(q.publicDesc)}</textarea></div>
<div class="field"><span class="lbl">Скрытое от игроков · заметки мастера</span><textarea data-bind="quests.${q.id}.secretDesc" spellcheck="false" style="min-height:140px">${h(q.secretDesc)}</textarea></div>
<label class="switch"><input type="checkbox" data-type="bool" data-bind="quests.${q.id}.secretHidden" ${q.secretHidden?'checked':''}><i></i><b>Скрывать заметки от игроков</b></label>
<div><span class="lbl" style="margin-bottom:5px">Глазами игрока</span><div id="q-preview">${questPreviewHTML(q)}</div></div>
</div>`}
function scrQuests(){
const q=questById(UI.questId)||state.quests[0];if(q)UI.questId=q.id;
return`<section class="sheet">${scrHead('Квесты','Слева — перечень: основные и побочные. В центре — задание, заказчик, место, картинка и действия. Справа — описание, скрытое от игроков.',`<button class="tbtn primary" data-act="q-add">${ic('plus')} Создать квест</button>`)}
<div class="quests-grid">
<div class="blk q-list-panel" style="padding:0"><div class="blk-head">${ic('quest')}<b>Перечень квестов</b><span class="count">${state.quests.length}</span></div>
<div class="q-list-body" id="q-list-body">${questListHTML()}</div>
<div class="q-list-foot"><button class="tbtn wide" data-act="q-add">${ic('plus')} Создать квест</button></div></div>
<div class="blk" style="padding:0" id="q-detail">${questDetailHTML(q)}</div>
<div class="blk q-notes-panel" style="padding:0" id="q-notes">${questNotesHTML(q)}</div>
</div></section>`}
function refreshQuestList(){const el=$('#q-list-body');if(el)el.innerHTML=questListHTML()}
function refreshQuestPreview(){const el=$('#q-preview'),q=questById(UI.questId);if(el&&q)el.innerHTML=questPreviewHTML(q)}
function scrFactions(){
const f=facById(UI.facId)||state.factions[0];if(f)UI.facId=f.id;
const list=state.factions.map(x=>`<button class="fac-item ${x.id===UI.facId?'on':''}" data-act="fac-select" data-id="${x.id}">${x.img?ava('','fac-ava',x.img):ava('flag','fac-ava')}<b>${h(x.name)}</b><span class="chip ${x.known?'on':''}">${x.known?'известна':'скрыта'}</span></button>`).join('');
const members=f?f.members.map(m=>{const b=bestById(m.npc);if(!b)return'';
return`<div class="mem-row">${ava(b.portrait.icon,'',b.img)}<div class="mn"><b>${h(b.name)}</b><span>${h(b.type)} · CR ${h(b.cr)}</span></div>
<button class="tbtn sm eye-btn ${m.open?'on':''}" data-act="fac-member-eye" data-fac="${f.id}" data-npc="${m.npc}" title="${m.open?'Скрыть НПС от игроков':'Открыть НПС игрокам'}">${ic(m.open?'eye':'eye-off')}</button>
<button class="tbtn sm danger" data-act="fac-member-del" data-fac="${f.id}" data-npc="${m.npc}" title="Убрать из фракции">×</button></div>`}).join(''):'';
const candidates=state.bestiary.filter(b=>f&&!f.members.some(m=>m.npc===b.id));
return`<section class="sheet">${scrHead('Фракции','Слева — перечень фракций с пометкой известности. В центре — НПС фракции и их видимость. Справа — эмблема, цели и место обитания.',`<button class="tbtn primary" data-act="fac-create">${ic('plus')} Создать фракцию</button>`)}
<div class="fac-grid">
<div class="blk" style="padding:0"><div class="blk-head">${ic('flag')}<b>Перечень фракций</b><span class="count">${state.factions.length}</span></div>
<div style="padding:6px">${list||'<div class="q-empty">Фракций пока нет.</div>'}</div>
<div class="q-list-foot"><button class="tbtn wide" data-act="fac-create">${ic('plus')} Создать фракцию</button></div></div>
<div class="blk" style="padding:0">
<div class="blk-head">${ic('users')}<b>${f?h(f.name):'Фракция не выбрана'}</b></div>
${f?`<div style="padding:9px;display:flex;flex-direction:column;gap:9px">
<label class="switch"><input type="checkbox" data-type="bool" data-bind="factions.${f.id}.known" ${f.known?'checked':''}><i></i><b>Открыть фракцию для игроков</b></label>
<span class="lbl">НПС во фракции · открыть / скрыть</span>
${members||'<div class="q-empty">Во фракции пока никого нет.</div>'}
<div style="display:flex;gap:6px;align-items:center"><select class="inp" id="facAddSel" style="flex:1">${candidates.map(b=>`<option value="${b.id}">${h(b.name)} · ${h(b.kind)}</option>`).join('')||'<option value="">Все НПС уже во фракции</option>'}</select>
<button class="tbtn" data-act="fac-add" data-fac="${f.id}">${ic('plus')} Добавить НПС</button></div>
</div>`:'<div class="void-box" style="margin:9px">Выберите или создайте фракцию.</div>'}
</div>
<div class="blk" style="padding:0"><div class="blk-head">${ic('pin')}<b>Информация о фракции</b></div>
${f?`<div style="padding:9px;display:flex;flex-direction:column;gap:9px">
<div style="display:flex;gap:9px;align-items:flex-start">${imgPick('factions.'+f.id,f.img,72)}<div class="field" style="flex:1"><span class="lbl">Эмблема фракции</span><span class="muted" style="font-size:10px">Клик по рамке — загрузить картинку.</span></div></div>
<div class="field"><span class="lbl">Название</span><input class="inp" data-bind="factions.${f.id}.name" value="${h(f.name)}"></div>
<div class="q-two"><div class="field"><span class="lbl">Страна</span><input class="inp" data-bind="factions.${f.id}.country" value="${h(f.country)}"></div>
<div class="field"><span class="lbl">Город</span><input class="inp" data-bind="factions.${f.id}.city" value="${h(f.city)}"></div></div>
<div class="field"><span class="lbl">Цели · только мастер</span><textarea data-bind="factions.${f.id}.goals" spellcheck="false">${h(f.goals)}</textarea></div>
<div class="field"><span class="lbl">Информация · видят игроки, если фракция открыта</span><textarea data-bind="factions.${f.id}.info" spellcheck="false">${h(f.info)}</textarea></div>
</div>`:'<div class="void-box" style="margin:9px">Нет данных.</div>'}
</div>
</div></section>`}
function scrVoid(){
const ent=UI.voidEnt;
const groups=[['Игроки',state.chars.map(c=>({id:c.id,name:c.name,icon:c.portrait.icon,img:c.img}))],
['НПС',state.bestiary.filter(b=>b.kind==='НПС').map(b=>({id:b.id,name:b.name,icon:b.portrait.icon,img:b.img}))],
['Существа',state.bestiary.filter(b=>b.kind!=='НПС').map(b=>({id:b.id,name:b.name,icon:b.portrait.icon,img:b.img}))]];
const list=groups.map(([g,a])=>`<div class="q-sec"><div class="q-sec-t">${g}<span>${a.length}</span></div>${a.map(x=>`<button class="q-item ${ent===x.id?'on':''}" data-act="void-ent" data-id="${x.id}"><span class="q-glyph">${x.img?`<img src="${x.img}" alt="">`:ic(x.icon)}</span><span class="q-info"><b>${h(x.name)}</b><span class="q-tags"><span class="chip red">заражение ${voidPct(x.id)}%</span></span></span></button>`).join('')}</div>`).join('');
const pool=state.void.pool.map(p=>`<div class="task-item"><span class="task-glyph" style="border-color:var(--red);color:var(--red-hi)">${ic('void')}</span>
<span style="flex:1;min-width:0"><b style="display:block;color:var(--bright);font-size:10.5px">${h(p.title)}</b><span style="color:var(--muted);font-size:9.5px">${h(p.desc)}</span></span>
<button class="tbtn sm" data-act="pool-edit" data-id="${p.id}" title="Изменить">${ic('edit')}</button>
<button class="tbtn sm danger" data-act="pool-del" data-id="${p.id}" title="Удалить">×</button></div>`).join('');
const entObj=charById(ent)||bestById(ent);
return`<section class="sheet">${scrHead('Пустота','Один процент заражения на носителя. Слева — кого редактируем и пул побочек, справа — ползунок и назначенные эффекты.',`<button class="tbtn primary" data-act="pool-add">${ic('plus')} Побочка в пул</button>`)}
<div class="shop-grid">
<div class="col">
<div class="blk" style="padding:0"><div class="blk-head">${ic('users')}<b>Кого редактируем</b></div><div style="padding:6px;max-height:340px;overflow-y:auto">${list}</div></div>
<div class="blk" style="padding:0"><div class="blk-head">${ic('void')}<b>Пул побочек пустоты</b><span class="count">${state.void.pool.length}</span></div>
<div style="padding:6px">${pool||'<div class="q-empty">Пул пуст.</div>'}</div>
<div class="q-list-foot"><button class="tbtn wide" data-act="pool-add">${ic('plus')} Добавить в пул</button></div></div>
</div>
<div class="blk" style="padding:0"><div class="blk-head">${ic('void')}<b>${entObj?h(entObj.name):'—'}</b><span class="chip red" style="margin-left:auto">заражение ${voidPct(ent)}%</span></div>
<div style="padding:9px">${voidBlock(ent,true)}</div></div>
</div></section>`}
function sideListHTML(){return sideQuests().map(q=>`<div class="side-row ${q.status==='cancelled'?'off':''}">
<input type="checkbox" ${q.status!=='cancelled'?'checked':''} data-qplay data-id="${q.id}" title="Побочка в игре">
<div class="stext"><b>${h(q.title)}</b><span>${q.scope==='personal'?'Личный · '+h(charNames(q.charIds)):'Общий'} · ${qStat(q.status)[1]}</span></div>
<button class="tbtn sm eye-btn ${q.issued?'on':''}" data-act="q-issue" data-id="${q.id}" title="${q.issued?'Скрыть от игрока':'Открыть игроку'}">${ic(q.issued?'eye':'eye-off')}</button></div>`).join('')}
function previewHTML(){const m=state.progress.main;
const pers=state.quests.filter(q=>q.scope==='personal'&&q.charIds.includes(UI.progressChar));
const com=sideQuests().filter(q=>q.scope==='common');
const block=list=>list.map(q=>{
if(q.status==='cancelled')return'';
if(!q.issued)return`<div class="pv-void">${ic('spark')} Пустота · скрыто мастером</div>`;
if(q.status==='failed')return`<div class="pv-row failed">${ic('x')}<div><b>${h(q.title)}</b><span class="tag">провалено</span></div></div>`;
if(q.status==='done')return`<div class="pv-row">${ic('check')}<div><b>${h(q.title)}</b><span class="tag">выполнено</span></div></div>`;
return`<div class="pv-row">${ic('spark')}<div><b>${h(q.title)}</b><span>${h(q.publicDesc)}</span></div></div>`}).join('');
const pR=block(pers),cR=block(com);
return`<div class="pv-quest">${h(m.name)}</div><div class="pv-bar"><i style="width:${m.shown}%"></i></div><div class="pv-pct num">${m.shown}% пройдено</div>
${pR?`<div class="pv-sub">Личное · ${h(charById(UI.progressChar)?.name||'')}</div>${pR}`:''}
${cR?`<div class="pv-sub">Общее</div>${cR}`:''}
${!pR&&!cR?`<div class="pv-void">${ic('moon')} Игрок видит лишь пустоту…</div>`:''}`}
function deltaText(){const m=state.progress.main,d=m.real-m.shown;
if(d>0)return`Игрок отстаёт от истины на <b class="num">${d}%</b> — он верит, что сделано меньше.`;
if(d<0)return`Игрок опережает истину на <b class="num">${-d}%</b> — он верит, что сделано больше.`;
return`Игрок видит истинный прогресс. Совпадение полное.`}
function refreshPlayerSide(){const sl=$('#side-list');if(sl)sl.innerHTML=sideListHTML();const pv=$('#pv');if(pv)pv.innerHTML=previewHTML()}
function rngHTML(id,val,color,label){return`<div class="rng" style="--p:${val}%;--c:${color}"><div class="rng-track"></div><div class="rng-fill"></div><div class="rng-thumb"></div><input type="range" min="0" max="100" value="${val}" data-range="${id}" aria-label="${h(label)}"></div>`}
function scrPlayerPreview(){
const c=charById(UI.progressChar)||state.chars[0];UI.progressChar=c.id;
const m=state.progress.main;
const chips=state.chars.map(x=>`<button class="pchar ${x.id===c.id?'on':''}" data-act="prog-char" data-id="${x.id}">${ava(x.portrait.icon,'',x.img)}<b>${h(x.name)}</b></button>`).join('');
return`<section class="sheet">${scrHead('Лист игрока · превью мастера','Весь лист 1 в 1 + прогресс: что игрок видит относительно настоящего, и какие побочки ему открыты.')}
<div class="pchar-row">${chips}</div>
<div class="player-grid">${sheetHTML(c)}
<div class="player-side">
<div class="blk" style="padding:0"><div class="blk-head">${ic('target')}<b>Прогресс кампании</b></div>
<div class="prog-body">
<div class="slider-row"><div class="lab"><span>Истинный прогресс · мастер</span><output id="out-real">${m.real}%</output></div>${rngHTML('real',m.real,'var(--accent)','Истинный прогресс')}</div>
<div class="slider-row"><div class="lab"><span>Видит игрок</span><output id="out-shown">${m.shown}%</output></div>${rngHTML('shown',m.shown,'#8f8f95','Прогресс, видимый игроку')}</div>
<div class="delta" id="pv-delta">${deltaText()}</div>
<div><span class="lbl" style="margin-bottom:5px">Побочки · выбор и видимость</span><div id="side-list">${sideListHTML()}</div></div>
<button class="tbtn wide" data-act="nav" data-screen="quests">${ic('quest')} Все квесты · личные и общие</button>
</div></div>
<div class="blk" style="padding:0"><div class="blk-head">${ic('eye')}<b>Глазами игрока</b></div><div class="pv-body" id="pv">${previewHTML()}</div></div>
</div></div></section>`}
/* ================= бой ================= */
function cellHTML(){const m=M();let out='';for(let y=0;y<m.rows;y++)for(let x=0;x<m.cols;x++){out+=`<div class="${cellClass(cellAt(x,y),x,y)}" data-act="cell" data-x="${x}" data-y="${y}"></div>`}return out}
function tokenHTML(t){const m=M(),cur=curTok(),p=t.hpMax>0?t.hp/t.hpMax:0,r=refOf(t);
return`<div class="token side-${t.side} hp-${hpCls(p)||'ok'} ${cur&&t.id===cur.id?'current':''} ${UI.selected===t.id?'selected':''} ${t.hp<=0?'dead':''}" data-id="${t.id}" style="width:${100/m.cols*.84}%;left:${(t.x+.5)/m.cols*100}%;top:${(t.y+.5)/m.rows*100}%">
<span class="tok-name">${h(t.name)}</span><div class="tok-face">${ava(t.portrait.icon,'',r&&r.img)}</div>
<div class="tok-bar ${hpCls(p)}"><i style="width:${clamp(p*100,0,100)}%"></i></div><div class="tok-hp num">${t.hp}/${t.hpMax}</div></div>`}
function initHTML(){const cur=curTok();return state.combat.order.map(id=>{const t=tokById(id);if(!t)return'';const r=refOf(t);
return`<button class="init-chip ${cur&&t.id===cur.id?'cur':''} ${t.hp<=0?'dead':''}" data-act="tok" data-id="${t.id}">${ava(t.portrait.icon,'',r&&r.img)}<span class="ii num">${t.init}</span><span>${h(t.name)}</span></button>`}).join('')}
const COST={a:'Действие',b:'Бонус',r:'Реакция',f:'Свободно'};
function spellsSec(t){
const c=refOf(t);if(!c||!c.spells||!c.spells.ability)return'';
const slotRes=t.res.map((r,i)=>({r,i})).filter(x=>x.r.n.startsWith('Ячейки'));
const prepared=c.spells.list.filter(s=>s.name&&+s.lvl>0);
const cantrips=c.spells.list.filter(s=>s.name&&+s.lvl===0);
return`<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Ячейки заклинаний</span>
${slotRes.map(x=>`<div class="res-row"><span class="rname">${h(x.r.n)}</span><span class="pips">${Array.from({length:x.r.max},(_,k)=>`<span class="pip ${k<x.r.used?'on-r':''}"></span>`).join('')}</span><span class="num">${x.r.max-x.r.used}/${x.r.max}</span></div>`).join('')||'<div class="muted" style="font-size:10px">Ячеек нет.</div>'}
<span class="lbl" style="margin:7px 0 5px">Подготовленные заклинания · клик — сотворить</span>
${prepared.map(s=>{const ri=t.res.findIndex(r=>r.n===`Ячейки ${s.lvl} круга`);const dry=ri>=0&&t.res[ri].used>=t.res[ri].max;
return`<button class="wbtn ${dry||t.act.a?'spent':''}" data-act="cast" data-lvl="${s.lvl}" title="${h(s.note||'')}">${ic('spark')}<span class="wname">${h(s.name)}</span><span class="cost">${s.lvl} круг</span></button>`}).join('')||'<div class="muted" style="font-size:10px">Не подготовлены.</div>'}
${cantrips.length?`<span class="lbl" style="margin:7px 0 5px">Заговоры</span>${cantrips.map(s=>`<button class="wbtn ${t.act.a?'spent':''}" data-act="cast" data-lvl="0">${ic('spark')}<span class="wname">${h(s.name)}</span><span class="cost">заговор</span></button>`).join('')}`:''}
</div>`}
function masterEditSec(t){
return`<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">${ic('edit')} Редактирование вне очереди</span>
<div class="field" style="margin-bottom:6px"><span class="lbl">Имя фишки</span><input class="inp" data-bind="tok.${t.id}.name" value="${h(t.name)}"></div>
<div class="stat-edit">
<div class="field"><span class="lbl">ХП</span><input class="inp num" type="number" min="0" data-type="num" data-bind="tok.${t.id}.hp" value="${t.hp}"></div>
<div class="field"><span class="lbl">ХП макс</span><input class="inp num" type="number" min="1" data-type="num" data-bind="tok.${t.id}.hpMax" value="${t.hpMax}"></div>
<div class="field"><span class="lbl">КД</span><input class="inp num" type="number" min="0" data-type="num" data-bind="tok.${t.id}.ac" value="${t.ac}"></div>
<div class="field"><span class="lbl">Иниц.</span><input class="inp num" type="number" data-type="num" data-bind="tok.${t.id}.init" value="${t.init}"></div>
<div class="field"><span class="lbl">Скор.</span><input class="inp num" type="number" min="0" step="5" data-type="num" data-bind="tok.${t.id}.speed" value="${t.speed}"></div>
</div>
<div class="field" style="margin-top:6px"><span class="lbl">Сторона</span><select class="inp" data-bind="tok.${t.id}.side"><option value="party" ${t.side==='party'?'selected':''}>Отряд / союзник</option><option value="foe" ${t.side==='foe'?'selected':''}>Противник</option></select></div>
<div class="q-act-grid" style="margin-top:7px">
<button class="tbtn sm" data-act="tok-sheet" data-id="${t.id}">${ic('book')} Лист / карточка</button>
<button class="tbtn sm" data-act="tok-sync" data-id="${t.id}">${ic('reset')} Синхр. статблок</button>
<button class="tbtn sm" data-act="turn-here" data-id="${t.id}">${ic('bolt')} Ход сюда</button>
<button class="tbtn sm" data-act="move-reset" data-id="${t.id}">${ic('wind')} Сброс движения</button>
<button class="tbtn sm danger" data-act="tok-del" data-id="${t.id}" style="grid-column:1/-1">${ic('trash')} Удалить из сцены</button>
</div></div>`}
function panelHTML(t,pl=false){
if(!t)return`<div class="void-box"><b>${pl?'Ваш персонаж не в этой сцене':'Фишка не выбрана'}</b>${pl?'Мастер ещё не ввёл вашего персонажа в текущую сцену боя.':'Кликните по любой фишке на поле — мастер видит её сводку.'}</div>`;
const cur=curTok(),isCur=cur&&t.id===cur.id,dead=t.hp<=0,over=!!state.combat.over,started=state.combat.started;
const ref=refOf(t),atks=getAttacks(t);
const others=state.combat.tokens.filter(o=>o.id!==t.id&&o.hp>0);
const tgt=others.find(o=>o.id===UI.target)||others.find(o=>o.side!==t.side)||others[0];
const traits=(ref&&Array.isArray(ref.traits)?ref.traits:[]).filter(x=>!x.cost);
const nextHint=(()=>{let i=state.combat.turnIndex;for(let k=0;k<state.combat.order.length;k++){i=(i+1)%state.combat.order.length;const n=tokById(state.combat.order[i]);if(n&&n.hp>0)return n.name}return'—'})();
const canEnd=started&&(!pl||isCur);
return`<div class="cp-head">${ava(t.portrait.icon,'',ref&&ref.img)}<div style="min-width:0"><h3>${h(t.name)}</h3>
<div class="cp-chips"><span class="chip ${t.side==='party'?'on':'red'}">${t.side==='party'?'Отряд':'Противник'}</span>${isCur&&!over?'<span class="chip on">'+ic('bolt')+' Ходит</span>':''}${dead?'<span class="chip red">Повержен</span>':''}</div></div></div>
<div class="cp-chips"><span class="chip">${ic('shield')} КД <b class="num">${t.ac}</b></span><span class="chip">${ic('wind')} <b class="num">${t.speed} фт</b></span><span class="chip">${ic('d20')} <b class="num">${t.init}</b></span></div>
<div class="cp-sec"><div class="cp-hp"><span class="cur num">${t.hp}</span><span class="max num">/ ${t.hpMax}</span><span class="lab">Хиты</span></div>${hpBar(t.hp,t.hpMax)}
${pl?'':`<div class="hp-edit"><input class="inp num" id="cb-hpval" type="number" min="1" value="5"><button class="tbtn sm danger" data-act="hp-apply" data-kind="dmg">${ic('sword')} Урон</button><button class="tbtn sm" data-act="hp-apply" data-kind="heal">${ic('heart')} Лечение</button></div>`}</div>
${pl?'':masterEditSec(t)}
<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Цель атаки</span>
<select class="inp" data-target>${others.map(o=>`<option value="${o.id}" ${tgt&&o.id===tgt.id?'selected':''}>${h(o.name)} · КД ${o.ac} · ${o.hp}/${o.hpMax}</option>`).join('')||'<option value="">Живых целей нет</option>'}</select></div>
<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Оружие · клик — бросок атаки</span>
${atks.map((a,i)=>`<button class="wbtn ${t.act.a||dead||over||(pl&&!isCur)?'spent':''}" data-act="attack" data-i="${i}">${ic(a.kind==='save'?'spark':'sword')}<span class="wname">${h(a.name)}</span><span style="text-align:right"><span class="wval">${a.kind==='save'?'спасбросок':h(a.bonus)}</span><br><span class="wdmg">${h(a.dmg)}</span></span></button>`).join('')||'<div class="muted" style="font-size:10px">Атак нет.</div>'}</div>
${t.abilities.length?`<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Способности · счётчик использований</span>${t.abilities.map((a,i)=>{const r=a.res!=null?t.res[a.res]:null;const dry=r&&r.used>=r.max;const spent=a.cost!=='f'&&t.act[a.cost];
return`<button class="wbtn ${spent||dry||dead||over||(pl&&!isCur)?'spent':''}" data-act="ability" data-i="${i}" title="${h(a.desc)}">${ic('spark')}<span class="wname">${h(a.n)}${r?` <span class="wdmg">· ${r.max-r.used}/${r.max}</span>`:''}</span><span class="cost">${COST[a.cost]}</span></button>`}).join('')}</div>`:''}
${pl?spellsSec(t):''}
${t.res.length&&!pl?`<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Счётчик ресурсов</span>${t.res.map((r,i)=>`<div class="res-row"><span class="rname">${h(r.n)}</span><span class="pips">${Array.from({length:r.max},(_,k)=>`<span class="pip ${k<r.used?'on-r':''}"></span>`).join('')}</span><span class="num">${r.used}/${r.max}</span><button class="tbtn sm" data-act="res-reset" data-i="${i}" title="Восстановить">${ic('reset')}</button></div>`).join('')}</div>`:''}
${traits.length?`<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Особенности статблока</span><div class="cp-chips">${traits.map(x=>`<span class="chip" title="${h(x.desc)}">${ic('spark')} ${h(x.n)}</span>`).join('')}</div></div>`:''}
<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Трекер хода${isCur?'':' · не его ход'}</span>
<div class="trk"><button class="act-pip ${t.act.a?'used':''}" data-act="pip" data-kind="a" ${pl?'disabled':''}>${ic('bolt')}Действие</button><button class="act-pip ${t.act.b?'used':''}" data-act="pip" data-kind="b" ${pl?'disabled':''}>${ic('spark')}Бонус</button><button class="act-pip ${t.act.r?'used':''}" data-act="pip" data-kind="r" ${pl?'disabled':''}>${ic('shield')}Реакция</button></div>
<div class="move-row"><div class="hpbar"><i style="width:${clamp(t.moveUsed/Math.max(1,t.speed)*100,0,100)}%"></i></div>${pl?'':`<button class="tbtn sm" data-act="move-reset" data-id="${t.id}" title="Сбросить передвижение">${ic('reset')}</button>`}</div>
<div class="move-lab num">Передвижение: осталось ${Math.max(0,t.speed-t.moveUsed)} из ${t.speed} фт</div></div>
${over?`<div class="cp-sec">${pl?'':'<button class="tbtn primary wide" data-act="combat-reset">'+ic('reset')+' Сбросить сцену</button>'}</div>`
:`<div class="cp-sec"><button class="tbtn primary wide" data-act="end-turn" ${canEnd?'':'disabled'}>Завершить ход ${ic('chev')}</button><div class="end-hint">${!started?'Бой не начат — сцена в подготовке':canEnd?'Следующий: '+h(nextHint):'Сейчас ходит не ваш персонаж'}</div></div>`}`}
function overHTML(){const o=state.combat.over;if(!o)return'';
return`<div class="board-over ${o}"><div><h2>${o==='win'?'Сцена очищена':'Тьма сомкнулась'}</h2><p>${o==='win'?'Все противники повержены. Отряд может выдохнуть — до следующего шёпота из стен.':'Все герои пали. Но у мастера есть право переписать эту сцену.'}</p>${isPlayer()?'':'<button class="tbtn primary" data-act="combat-reset">'+ic('reset')+' Сбросить сцену</button>'}</div></div>`}
function sceneBar(){
return`<div class="scene-bar">${ic('map')}<span class="lbl" style="margin:0">Сцены боя</span>
<select data-scene>${state.scenes.map(s=>`<option value="${s.id}" ${s.id===state.activeScene?'selected':''}>${h(s.name)} · ${s.map.cols}×${s.map.rows} · ${s.tokens.length} фишек${s.started?' · бой идёт':''}</option>`).join('')}</select>
<button class="tbtn sm" data-act="scene-new">${ic('plus')} Новая</button>
<button class="tbtn sm" data-act="scene-dup">${ic('copy')} Дублировать</button>
<button class="tbtn sm" data-act="scene-rename">${ic('edit')} Имя</button>
<button class="tbtn sm danger" data-act="scene-del">${ic('trash')}</button>
<span style="flex:1"></span>
<button class="tbtn sm ${UI.mapEdit?'on':''}" data-act="map-edit">${ic('map')} Редактор карты</button>
<button class="tbtn sm" data-act="combat-add">${ic('plus')} Участник</button>
${state.combat.started?`<button class="tbtn sm" data-act="combat-reset">${ic('reset')} Сброс</button>`:`<button class="tbtn sm primary" data-act="combat-start">${ic('play')} Начать бой</button>`}
</div>`}
function mapBar(){const m=M();
return`<div class="map-bar">${ic('map')}<span class="lbl" style="margin:0">Кисть:</span>
${[['.','Пол'],['#','Стена'],['p','Колонна'],['~','Вода'],['r','Руна'],['a','Алтарь']].map(([ch,n])=>`<button class="tbtn sm ${UI.mapBrush===ch?'on':''}" data-act="map-brush" data-ch="${ch}">${n}</button>`).join('')}
<span class="muted" style="font-size:10px">Размер:</span><input class="inp num" id="mapCols" type="number" min="8" max="26" value="${m.cols}"><span class="muted">×</span><input class="inp num" id="mapRows" type="number" min="6" max="18" value="${m.rows}">
<button class="tbtn sm" data-act="map-resize">Применить</button>
<button class="tbtn sm" data-act="map-border">Рамка стен</button>
<button class="tbtn sm" data-act="map-clear">Очистить</button>
<button class="tbtn sm primary" data-act="map-edit" style="margin-left:auto">Готово</button>
<span class="muted" style="font-size:9px;width:100%">Кликайте или ведите пальцем/мышью по клеткам — кисть рисует. Фишки на препятствиях переносятся на свободные клетки.</span></div>`}
function combatScreen(pl){
const sel=pl?myTok():tokById(UI.selected);
if(pl&&sel)UI.selected=sel.id;
const cur=curTok(),m=M(),c=state.combat;
return`<section class="sheet">${scrHead('Поле боя',pl?`Сцена «${h(c.name)}». Вы двигаете только свою фишку и только в свой ход (5 фт за клетку). Клик по ближайшей фишке — окно взаимодействия. Обводка: зелёная / жёлтая / красная по ХП.`:'Мастер готовит несколько сцен и переключается между ними. Редактор карты, заготовка НПС и монстров, правка статов вне очереди, передача хода и запуск боя.',pl?'':`<button class="tbtn" data-act="nav" data-screen="best">${ic('skull')} Бестиарий</button>`)}
${pl&&!c.started?`<div class="turn-banner" style="border-color:var(--soft)">${ic('map')}<b>Мастер готовит сцену</b><span class="muted" style="font-size:10px">Бой ещё не начат — можно осмотреть поле и свою сводку.</span></div>`:''}
${pl&&cur&&sel&&cur.id===sel.id&&!c.over?`<div class="turn-banner">${ic('bolt')}<b>Ваш ход!</b><span class="muted" style="font-size:10px">Раунд ${c.round}. Двигайте фишку, атакуйте и завершите ход.</span></div>`:''}
${!pl?sceneBar():''}
<div class="combat-grid">
<aside class="blk cb-side" id="cb-panel">${panelHTML(sel,pl)}</aside>
<div class="cb-main">
<div class="blk cb-top"><span class="round-badge">${ic('d20')} ${c.started?`Раунд <span id="cb-round" class="num">${c.round}</span>`:'Подготовка'}</span><div class="init-strip" id="cb-init">${initHTML()||'<span class="muted" style="font-size:10px">Нет участников — добавьте фишки</span>'}</div></div>
${(!pl&&UI.mapEdit)?mapBar():''}
<div class="blk board-wrap"><div class="board-scroll"><div class="board ${(!pl&&UI.mapEdit)?'editing':''}" id="board" style="aspect-ratio:${m.cols}/${m.rows};min-width:${m.cols*42}px"><div class="cells" style="grid-template-columns:repeat(${m.cols},1fr);grid-template-rows:repeat(${m.rows},1fr)">${cellHTML()}</div>${c.tokens.map(tokenHTML).join('')}</div></div><div id="cb-over">${overHTML()}</div></div>
<div class="blk" style="padding:0"><div class="blk-head">${ic('scroll')}<b>Журнал сцены</b><span class="count">${h(c.name)}</span></div><div class="cb-log" id="cb-log">${c.log.map(l=>`<div class="lg ${l.c}">${l.t}</div>`).join('')}</div></div>
</div></div></section>`}
/* ================= экраны игрока ================= */
function combatBanner(){
const c=state.combat;if(!c)return'';
const cur=curTok(),me=myTok();
if(c.over)return`<div class="turn-banner" style="border-color:var(--soft)">${ic('flag')}<b>Бой окончен</b><span class="muted" style="font-size:10px">${c.over==='win'?'Отряд победил.':'Отряд пал.'}</span><button class="tbtn sm" data-act="pnav" data-screen="combat">${ic('swords')} К полю боя</button></div>`;
if(!c.started)return`<div class="turn-banner" style="border-color:var(--soft)">${ic('map')}<b>Сцена «${h(c.name)}»</b><span class="muted" style="font-size:10px">Мастер готовит бой.</span><button class="tbtn sm" data-act="pnav" data-screen="combat">${ic('swords')} Смотреть поле</button></div>`;
const mine=cur&&me&&cur.id===me.id;
return`<div class="turn-banner">${ic('swords')}<b>Идёт бой · раунд ${c.round}</b><span class="muted" style="font-size:10px">Сцена «${h(c.name)}» · ход: ${h(cur?cur.name:'—')}${mine?' · это вы!':''}</span><button class="tbtn sm ${mine?'primary pulse':''}" data-act="pnav" data-screen="combat">${ic('swords')} ${mine?'Ваш ход — в бой':'В бой'}</button></div>`}
function pSheet(){
const c=myChar();
return`<section class="sheet">${scrHead('Лист персонажа','Вы редактируете только свой лист: статы, снаряжение, заклинания и портрет. Заражение пустотой ведёт мастер.')}
${combatBanner()}${sheetHTML(c)}${voidBlock(c.id,false)}</section>`}
function pQuests(){
const me=myChar();
const mine=state.quests.filter(q=>q.issued&&q.status!=='cancelled'&&q.scope==='personal'&&q.charIds.includes(me.id));
const common=state.quests.filter(q=>q.issued&&q.status!=='cancelled'&&q.scope==='common');
const card=q=>{const st=qStat(q.status);
return`<div class="blk pq-card">
<div class="pq-head">${q.img?`<span class="pq-img"><img src="${q.img}" alt=""></span>`:''}
<div style="flex:1;min-width:0"><b>${h(q.title)}</b><div class="where">${h(q.giver)} · ${h(q.country)}, ${h(q.city)}</div></div>
<span class="chip ${q.status==='done'?'solid':q.status==='failed'?'red':'on'}">${ic(st[2])} ${st[1]}</span></div>
<p>${h(q.publicDesc)||'Мастер ещё не добавил открытое описание.'}</p>
${q.tasks.length?`<div class="qpv-tasks">${q.tasks.map(t=>`<div class="qpv-task ${t.state}">${ic(t.state==='done'?'check':t.state==='failed'?'x':'spark')}<span>${h(t.text)}</span></div>`).join('')}</div>`:''}
${!q.secretHidden&&q.secretDesc?`<div class="qpv-secret"><b>Открытые заметки мастера</b>${h(q.secretDesc)}</div>`:''}
</div>`};
return`<section class="sheet">${scrHead('Квесты','Ваши личные задания и общие дела отряда. Отмечать выполнение может только мастер — здесь вы видите цель, заказчика, место и список заданий.')}
${combatBanner()}
<div class="blk" style="margin-bottom:10px"><span class="lbl" style="margin-bottom:6px">${ic('user')} Мои квесты · ${h(me.name)}</span>
<div class="pq-grid">${mine.map(card).join('')||'<div class="q-empty">Личных квестов пока нет.</div>'}</div></div>
<div class="blk"><span class="lbl" style="margin-bottom:6px">${ic('users')} Общие квесты отряда</span>
<div class="pq-grid">${common.map(card).join('')||'<div class="q-empty">Общих квестов пока нет.</div>'}</div></div>
</section>`}
function pFactions(){
const known=state.factions.filter(f=>f.known);
const f=facById(UI.pFaction)&&facById(UI.pFaction).known?facById(UI.pFaction):known[0];
if(f)UI.pFaction=f.id;
const openMembers=f?f.members.filter(m=>m.open).map(m=>bestById(m.npc)).filter(Boolean):[];
const npc=openMembers.find(b=>b.id===UI.pNpc)||openMembers[0];
if(npc)UI.pNpc=npc.id;
const list=known.map(x=>`<button class="fac-item ${f&&x.id===f.id?'on':''}" data-act="pf-select" data-id="${x.id}">${x.img?ava('','fac-ava',x.img):ava('flag','fac-ava')}<b>${h(x.name)}</b><span class="chip">${x.members.filter(m=>m.open).length} НПС</span></button>`).join('');
return`<section class="sheet">${scrHead('Фракции','Известные вам фракции и те их члены, которых мастер открыл. Всё остальное — за ширмой.')}
${combatBanner()}
<div class="pfac-grid">
<div class="blk" style="padding:0"><div class="blk-head">${ic('flag')}<b>Фракции</b></div><div style="padding:6px">${list||'<div class="q-empty">Пока ни одна фракция не известна.</div>'}</div></div>
<div class="col">
${f?`<div class="blk" style="display:flex;gap:10px;align-items:flex-start">${f.img?ava('','',f.img,'width:64px;height:64px;flex:none'):''}<div><span class="lbl" style="margin-bottom:5px">${ic('pin')} ${h(f.country)}, ${h(f.city)}</span>
<h3 style="color:var(--bright);font-size:16px;font-weight:700">${h(f.name)}</h3>
<p style="color:var(--text);font-size:11px;margin-top:6px">${h(f.info)}</p></div></div>
${npc?`<div class="blk"><div class="blk-head" style="margin:-7px -7px 9px;padding:7px 8px">${ic('user')}<b>${h(npc.name)}</b><span class="chip" style="margin-left:auto">${h(npc.type)}</span></div>
<div class="npc-card">${ava(npc.portrait.icon,'',npc.img)}
<div><span class="lbl" style="margin-bottom:5px">Вся инфа, открытая вам</span>
<p>${h(npc.publicDesc)||'Мастер ещё не добавил описание.'}</p>
<div style="margin-top:9px"><span class="lbl" style="margin-bottom:4px">Заражение пустотой</span><div class="voidbar"><i style="width:${voidPct(npc.id)}%"></i></div><div class="num" style="color:var(--muted);font-size:9px;text-align:right;margin-top:2px">${voidPct(npc.id)}%</div></div>
</div></div></div>`:'<div class="void-box"><b>НПС не открыты</b>Мастер ещё не показал никого из этой фракции.</div>'}
<div class="blk" style="padding:0"><div class="blk-head">${ic('users')}<b>Перечень НПС</b></div>
<div class="npc-strip">${openMembers.map(b=>`<button class="npc-chip ${npc&&b.id===npc.id?'on':''}" data-act="pn-select" data-id="${b.id}">${ava(b.portrait.icon,'',b.img)}<span>${h(b.name)}</span></button>`).join('')||'<span class="muted" style="font-size:10px">Пусто.</span>'}</div></div>`
:'<div class="void-box"><b>Фракции скрыты</b>Мастер ещё не открыл вам ни одной фракции.</div>'}
</div>
</div></section>`}
function walletHTML(c){return[['pp','ПМ'],['gp','ЗМ'],['ep','ЭМ'],['sp','СМ'],['cp','ММ']].map(x=>`<span class="chip ${x[0]==='gp'?'gold':''}"><b class="num">${c.coins[x[0]]}</b> ${x[1]}</span>`).join('')}
function pShop(){
const c=myChar();
const s=shopById(UI.shopTpl)||state.shops[0];
if(!s)return`<section class="sheet">${scrHead('Лавка','Пока нет ни одной лавки.')}<div class="void-box"><b>Лавки закрыты</b>Мастер ещё не открыл торговлю.</div></section>`;
UI.shopTpl=s.id;
const tpls=state.shops.map(t=>`<button class="tpl ${t.id===s.id?'on':''}" data-act="shop-tpl" data-id="${t.id}">${ava(t.icon)}<span class="tname">${h(t.name)}</span><span class="tcount">${t.items.filter(i=>i.avail>0).length}</span></button>`).join('');
const items=s.items.map(it=>`<button class="shop-item ${it.avail===0?'out':''}" data-act="buy-open" data-shop="${s.id}" data-id="${it.id}" ${it.avail===0?'disabled':''}>
${it.img?`<span class="thumb"><img src="${it.img}" alt=""></span>`:ava(it.icon)}
<b>${h(it.name)}</b><div class="pr"><span>${it.price} зм</span><span>${it.avail>0?'в наличии '+it.avail:'нет'}</span></div></button>`).join('');
return`<section class="sheet">${scrHead('Лавка','Кликните товар, откройте карточку и купите нужное количество. Деньги спишутся автоматически, покупка упадёт в инвентарь как «РЕСУРС × N».')}
${combatBanner()}
<div class="shop-grid">
<div class="col">
<div class="blk" style="padding:0"><div class="blk-head">${ic('box')}<b>Список лавок</b></div><div class="tpl-list">${tpls}</div></div>
<div class="blk" style="padding:0"><div class="blk-head">${ic('coins')}<b>Кошелёк</b></div><div class="wallet" id="wallet">${walletHTML(c)}</div></div>
<div class="blk" style="padding:0"><div class="blk-head">${ic('box')}<b>Инвентарь</b><span class="count">${c.inventory.length}</span></div>
<div style="padding:6px" id="invList">${c.inventory.map((it,i)=>`<div class="inv-row"><span>${h(it)}</span><button class="tbtn sm danger" data-act="inv-del" data-i="${i}">×</button></div>`).join('')||'<div class="q-empty">Пусто.</div>'}</div></div>
</div>
<div class="blk" style="padding:0"><div class="pool-head">${ava(s.icon)}<div><h3>${h(s.name)}</h3><div class="agg">${s.items.filter(i=>i.avail>0).length} позиций в наличии</div></div></div>
<div class="shop-items">${items||'<div class="void-box">Лавка пуста.</div>'}</div></div>
</div></section>`}
function openBuy(shopId,itemId){
const s=shopById(shopId),it=s?.items.find(i=>i.id===itemId);if(!it||it.avail<=0)return;
UI.buyItem={shopId,itemId};
openModal({title:`Купить — ${it.name}`,size:460,
body:`<div style="display:flex;gap:12px;align-items:flex-start">
${ava(it.icon,'',it.img,'width:84px;height:84px;flex:none')}
<div style="min-width:0"><b style="color:var(--bright);font-size:14px">${h(it.name)}</b>
<p style="color:var(--muted);font-size:11px;margin-top:4px">${h(it.desc)}</p>
<div class="cp-chips" style="margin-top:6px"><span class="chip gold">${it.price} зм / шт</span><span class="chip">в наличии ${it.avail}</span></div></div></div>
<form data-form="buy" id="form-buy" style="margin-top:12px">
<div class="field"><span class="lbl">Количество</span>${stepper('',1,1,it.avail)}</div>
<div class="buy-total" style="margin-top:10px"><span>Итого</span><b class="num" id="buyTotal">${it.price} зм</b></div>
<div class="muted" style="font-size:10px;margin-top:6px">Кошелёк: <span id="buyWallet">${moneyStr(myChar())}</span></div>
</form>`,
footer:`<button class="tbtn" data-act="modal-close">Отмена</button><button class="tbtn primary" type="submit" form="form-buy">${ic('coins')} Купить</button>`});
const inp=$('#form-buy .stepper input');
inp.addEventListener('input',()=>{const q=clamp(parseInt(inp.value)||1,1,it.avail);$('#buyTotal').textContent=(Math.round(q*it.price*100)/100)+' зм'});
}
function openInteract(id){
const t=tokById(id),me=myTok();if(!t||!me)return;
const ref=refOf(t),isChar=t.ref.startsWith('char:');
const p=t.hpMax>0?t.hp/t.hpMax:0;
const stateWord=p<=.25?'при смерти':p<=.5?'ранен':'цел';
const desc=isChar?(ref?`${ref.race} · ${ref.cls}`:''):(ref&&ref.publicDesc?ref.publicDesc:'Мастер ещё не добавил описание этого существа.');
const canAct=state.combat.started&&curTok()&&curTok().id===me.id;
openModal({title:`Взаимодействие — ${t.name}`,size:460,
body:`<div style="display:flex;gap:12px;align-items:flex-start">${ava(t.portrait.icon,'',ref&&ref.img,'width:74px;height:74px;flex:none')}
<div style="min-width:0"><div class="cp-chips"><span class="chip ${t.side==='party'?'on':'red'}">${t.side==='party'?'Отряд':'Противник'}</span><span class="chip ${p<=.25?'red':p<=.5?'gold':'green'}">${stateWord}</span></div>
<div style="margin-top:7px">${hpBar(t.hp,t.hpMax)}</div>
<p style="color:var(--text);font-size:11px;margin-top:7px">${h(desc)}</p></div></div>
<div class="cp-sec" style="margin-top:10px"><span class="lbl" style="margin-bottom:5px">Атаковать своим оружием${canAct?'':' · сейчас не ваш ход'}</span>
${getAttacks(me).map((a,i)=>`<button class="wbtn ${!canAct||me.act.a||me.hp<=0||state.combat.over?'spent':''}" data-act="interact-attack" data-target="${t.id}" data-i="${i}">${ic('sword')}<span class="wname">${h(a.name)}</span><span style="text-align:right"><span class="wval">${h(a.bonus)}</span><br><span class="wdmg">${h(a.dmg)}</span></span></button>`).join('')}</div>`,
footer:`<button class="tbtn" data-act="interact-target" data-target="${t.id}">${ic('target')} Выбрать целью</button><button class="tbtn" data-act="modal-close">Закрыть</button>`});
}
function openCombatAdd(){
const optsB=state.bestiary.map(b=>`<option value="best:${b.id}">${h(b.name)} · ${h(b.kind)} · CR ${h(b.cr)}</option>`).join('');
const optsC=state.chars.map(c=>`<option value="char:${c.id}">${h(c.name)} · ${h(c.cls)}</option>`).join('');
openModal({title:`Участник в сцену «${state.combat.name}»`,size:520,
body:`<form data-form="combat-add" id="form-cadd"><div class="form-grid">
<div class="field full"><span class="lbl">Кто входит в сцену</span><select class="inp" name="ref" id="caddRef"><optgroup label="НПС и существа">${optsB}</optgroup><optgroup label="Персонажи игроков">${optsC}</optgroup></select></div>
<div class="field"><span class="lbl">Инициатива</span><input class="inp num" type="number" name="init" id="caddInit" value="${rollDie(20)}"></div>
<div class="field"><span class="lbl">ХП сейчас</span><input class="inp num" type="number" min="0" name="hp" id="caddHp" value=""></div>
<div class="field"><span class="lbl">Количество</span><input class="inp num" type="number" min="1" max="6" name="count" value="1"></div>
<div class="field"><span class="lbl">Сторона</span><select class="inp" name="side"><option value="foe">Противник</option><option value="party">Отряд / союзник</option></select></div>
<div class="field full"><span class="lbl">Имя (для копий)</span><input class="inp" name="name" placeholder="пусто = имя из карточки"></div>
</div></form>`,
footer:`<span class="muted" style="font-size:10px">Фишки встанут на свободные клетки текущей сцены</span><button class="tbtn primary" type="submit" form="form-cadd">${ic('plus')} Добавить</button>`});
const sync=()=>{const v=$('#caddRef').value;const[k,id]=v.split(':');const o=k==='best'?bestById(id):charById(id);if(o)$('#caddHp').value=o.hpCur};
$('#caddRef').addEventListener('change',sync);sync();
}
function openSceneForm(mode){
const s=state.combat;
if(mode==='rename'){openModal({title:'Переименовать сцену',size:420,
body:`<form data-form="scene-rename"><div class="field"><span class="lbl">Название сцены</span><input class="inp" name="name" required maxlength="60" value="${h(s.name)}" autofocus></div></form>`,
footer:`<button class="tbtn" data-act="modal-close">Отмена</button><button class="tbtn primary" type="submit">Сохранить</button>`});return}
openModal({title:'Новая сцена боя',size:520,
body:`<form data-form="scene-new"><div class="form-grid">
<div class="field full"><span class="lbl">Название сцены</span><input class="inp" name="name" required maxlength="60" placeholder="Например: Crypt / Двор / Мост" autofocus></div>
<div class="field full"><span class="lbl">Заготовка карты</span><select class="inp" name="kind">
<option value="crypt">Склеп с колоннами и алтарём</option><option value="tavern">Таверна: стойка и столы</option>
<option value="clearing">Поляна с камнями</option><option value="bridge">Мост через топь</option><option value="empty">Пустой зал</option></select></div>
<div class="field"><span class="lbl">Ширина, клеток</span><input class="inp num" type="number" name="cols" min="8" max="26" value="15"></div>
<div class="field"><span class="lbl">Высота, клеток</span><input class="inp num" type="number" name="rows" min="6" max="18" value="9"></div>
<div class="field full"><label class="switch"><input type="checkbox" name="copy"><i></i><b>Скопировать участников текущей сцены</b></label></div>
</div></form>`,
footer:`<span class="muted" style="font-size:10px">Сцену можно заготовить заранее и переключаться в любой момент</span><button class="tbtn primary" type="submit">${ic('plus')} Создать сцену</button>`});
}
const SCREENS={rooms:scrRooms,chars:scrChars,best:scrBest,shop:scrShop,events:scrEvents,quests:scrQuests,factions:scrFactions,void:scrVoid,player:scrPlayerPreview,combat:()=>combatScreen(false)};
const PSCREENS={sheet:pSheet,quests:pQuests,combat:()=>combatScreen(true),factions:pFactions,shop:pShop};
const NAV=[['rooms','Комнаты','door'],['chars','Персонажи','users'],['best','Бестиарий','skull'],['shop','Лавка','coins'],['events','События','scroll'],['quests','Квесты','quest'],['factions','Фракции','flag'],['void','Пустота','void'],['player','Игрок','book'],['combat','Бой','swords']];
const PNAV=[['sheet','Лист','book'],['quests','Квесты','quest'],['combat','Бой','swords'],['factions','Фракции','flag'],['shop','Лавка','coins']];
function render(){
const sess=state.session;
const room=state.rooms.find(r=>r.id===state.activeRoom);
$('#sessChip').innerHTML=sess?`<span class="year">${ic(sess.role==='master'?'d20':'user')}<span>${sess.role==='master'?'Мастер':'Игрок: '+h(myChar().name)}${room?' · '+h(room.name):''}</span></span>`:`<span class="year">${ic('door')}<span>Лобби · выберите комнату</span></span>`;
const mineTurn=isPlayer()&&curTok()&&myTok()&&curTok().id===myTok().id&&!state.combat.over;
$('#nav').innerHTML=!sess?'':isPlayer()
?PNAV.map(([id,n,i])=>`<button class="tbtn ${state.playerScreen===id?'on':''} ${id==='combat'&&mineTurn?'pulse':''}" data-act="pnav" data-screen="${id}">${ic(i)} ${n}${id==='combat'&&mineTurn?' · ваш ход':''}</button>`).join('')
:NAV.map(([id,n,i])=>`<button class="tbtn ${state.screen===id?'on':''}" data-act="nav" data-screen="${id}">${ic(i)} ${n}</button>`).join('');
$('#diceBtn').style.display=sess?'':'none';
$('#sessBtns').innerHTML=sess?`<button class="tbtn sm" data-act="session-switch">${ic('reset')} Сменить роль</button><button class="tbtn sm" data-act="session-exit">${ic('door')} Выйти</button>`:'';
const el=$('#screen');
if(!sess)el.innerHTML=scrRooms();
else el.innerHTML=isPlayer()?(PSCREENS[state.playerScreen]||pSheet)():(SCREENS[state.screen]||scrRooms)();
el.classList.remove('in');void el.offsetWidth;el.classList.add('in');
$$('[data-sheet]').forEach(r=>recalcSheet(r,charById(r.dataset.sheet)));
const log=$('#cb-log');if(log)log.scrollTop=log.scrollHeight;
}
/* ================= бой: логика ================= */
function logLine(t,c=''){state.combat.log.push({t,c});if(state.combat.log.length>80)state.combat.log.shift();const el=$('#cb-log');if(el){el.insertAdjacentHTML('beforeend',`<div class="lg ${c}">${t}</div>`);el.scrollTop=el.scrollHeight}}
function floatText(t,txt,cls){const b=$('#board');if(!b)return;const s=document.createElement('span');s.className='float-txt '+cls;s.textContent=txt;const m=M();s.style.left=(t.x+.5)/m.cols*100+'%';s.style.top=(t.y+.5)/m.rows*100+'%';b.append(s);s.addEventListener('animationend',()=>s.remove())}
function updToken(t){const el=$(`.token[data-id="${t.id}"]`);if(!el)return;const m=M(),cur=curTok(),p=t.hpMax>0?t.hp/t.hpMax:0,r=refOf(t);
el.style.left=(t.x+.5)/m.cols*100+'%';el.style.top=(t.y+.5)/m.rows*100+'%';
el.classList.toggle('current',!!cur&&cur.id===t.id);el.classList.toggle('selected',UI.selected===t.id);el.classList.toggle('dead',t.hp<=0);
el.classList.toggle('side-foe',t.side==='foe');el.classList.toggle('side-party',t.side==='party');
el.classList.remove('hp-ok','hp-warn','hp-low');el.classList.add('hp-'+(hpCls(p)||'ok'));
$('.tok-hp',el).textContent=`${t.hp}/${t.hpMax}`;const bar=$('.tok-bar',el);bar.className='tok-bar '+hpCls(p);$('i',bar).style.width=clamp(p*100,0,100)+'%';
const nm=$('.tok-name',el);if(nm)nm.textContent=t.name;
const face=$('.tok-face',el);if(face)face.innerHTML=ava(t.portrait.icon,'',r&&r.img)}
function updTokens(){state.combat.tokens.forEach(updToken)}
function updPanel(){const el=$('#cb-panel');if(el)el.innerHTML=panelHTML(isPlayer()?myTok():tokById(UI.selected),isPlayer())}
function updInit(){const el=$('#cb-init');if(el)el.innerHTML=initHTML()||'<span class="muted" style="font-size:10px">Нет участников</span>';const r=$('#cb-round');if(r)r.textContent=state.combat.round}
function updOver(){const el=$('#cb-over');if(el)el.innerHTML=overHTML()}
function selectToken(id){UI.selected=id;updTokens();updPanel();updInit()}
function resortOrder(){const c=state.combat;const curId=c.order[c.turnIndex];
c.order.sort((a,b)=>{const ta=tokById(a),tb=tokById(b);return((tb&&tb.init)||0)-((ta&&ta.init)||0)});
const i=c.order.indexOf(curId);c.turnIndex=i>=0?i:0}
function pickTarget(t){const others=state.combat.tokens.filter(o=>o.id!==t.id&&o.hp>0);const ch=others.find(o=>o.id===UI.target)||others.find(o=>o.side!==t.side)||others[0];if(ch)UI.target=ch.id;return ch}
function shakeTok(t){const el=$(`.token[data-id="${t.id}"]`);if(el){el.classList.remove('shake');void el.offsetWidth;el.classList.add('shake')}}
function animTok(t,cls){const el=$(`.token[data-id="${t.id}"]`);if(el){el.classList.remove(cls);void el.offsetWidth;el.classList.add(cls);setTimeout(()=>el.classList.remove(cls),450)}}
function checkEnd(){const c=state.combat;if(c.over||!c.tokens.length||!c.started)return;
const foes=c.tokens.filter(t=>t.side==='foe'&&t.hp>0).length,party=c.tokens.filter(t=>t.side==='party'&&t.hp>0).length;
if(!foes){c.over='win';logLine('Все противники повержены. Победа!','lg-hit');toast('Победа! Сцена очищена.')}
else if(!party){c.over='lose';logLine('Отряд пал. Тьма сомкнулась…','lg-dmg');toast('Отряд пал…','danger')}
if(c.over){updOver();updPanel();updInit()}}
function applyDamage(target,amount){target.hp=Math.max(0,target.hp-amount);floatText(target,'−'+amount,'');animTok(target,'anim-hit');if(target.hp<=0)logLine(`${h(target.name)} повержен!`,'lg-dmg');updToken(target);checkEnd()}
function performAttack(t,target,i){
if(!t||!target)return;
const c=state.combat;
if(c.over)return toast('Бой окончен — сбросьте сцену.');
if(isPlayer()&&(!c.started||!curTok()||curTok().id!==t.id))return toast('Атаковать можно только в свой ход.');
if(t.hp<=0)return toast('Эта фишка повержена.');
if(target.hp<=0)return toast('Цель уже повержена — выберите другую.');
if(t.act.a){shakeTok(t);return toast('Действие уже потрачено. Завершите ход или снимите отметку.')}
const a=getAttacks(t)[i];if(!a)return;
animTok(t,'anim-act');t.act.a=true;
if(a.kind==='save'){const dr=rollDice(a.dmg,false);logLine(`${h(t.name)} · ${h(a.name)} → ${h(target.name)}: спасбросок у цели · ${dr.txt} урона`,'lg-hit');applyDamage(target,dr.total);updPanel();save();return}
const r=rollDie(20),bonus=parseInt(a.bonus)||0,total=r+bonus,crit=r===20,hit=crit||(r!==1&&total>=target.ac);
if(hit){const dr=rollDice(a.dmg,crit);if(crit)floatText(t,'КРИТ!','ft-crit');
logLine(`${h(t.name)} · ${h(a.name)} → ${h(target.name)}: d20 ${r}${fm(bonus)}=${total} ${crit?'★ крит':'✓ против КД '+target.ac} · ${dr.txt} урона`,'lg-hit');applyDamage(target,dr.total);
toast(`${h(a.name)}: ${total} против КД ${target.ac} — попадание, ${dr.total} урона.`)}
else{floatText(target,'мимо','ft-miss');logLine(`${h(t.name)} · ${h(a.name)} → ${h(target.name)}: d20 ${r}${fm(bonus)}=${total} ✗ мимо КД ${target.ac}`,'lg-miss');toast(`${h(a.name)}: ${total} против КД ${target.ac} — мимо.`)}
updPanel();save()}
function doAttack(i){const t=isPlayer()?myTok():tokById(UI.selected);if(!t)return;const target=pickTarget(t);if(!target)return toast('Живых целей нет.');performAttack(t,target,i)}
function doAbility(i){const t=isPlayer()?myTok():tokById(UI.selected);if(!t)return;
const c=state.combat;
if(c.over)return toast('Бой окончен — сбросьте сцену.');
if(isPlayer()&&(!c.started||!curTok()||curTok().id!==t.id))return toast('Способности доступны только в свой ход.');
if(t.hp<=0)return toast('Эта фишка повержена.');
const a=t.abilities[i];if(!a)return;
if(a.cost!=='f'&&t.act[a.cost]){shakeTok(t);return toast(`${COST[a.cost]} уже использовано в этом ходу.`)}
const r=a.res!=null?t.res[a.res]:null;
if(r&&r.used>=r.max){shakeTok(t);return toast(`Ресурс «${h(r.n)}» исчерпан.`)}
animTok(t,'anim-act');let extra='';
if(a.dmg){const target=pickTarget(t);if(!target)return toast('Живых целей нет.');const dr=rollDice(a.dmg,false);extra=` · ${dr.txt} урона по «${h(target.name)}»`;applyDamage(target,dr.total)}
else if(a.heal){const target=a.self?t:(state.combat.tokens.find(o=>o.id===UI.target&&o.hp>0)||t);const hr=rollDice(a.heal,false);const real=Math.min(hr.total,target.hpMax-target.hp);target.hp=Math.min(target.hpMax,target.hp+hr.total);floatText(target,'+'+real,'ft-heal');extra=` · ${hr.txt} → лечение «${h(target.name)}»`;updToken(target)}
if(a.cost!=='f')t.act[a.cost]=true;if(a.grant)t.act[a.grant]=false;if(r)r.used++;
logLine(`${h(t.name)} · ${h(a.n)} (${COST[a.cost].toLowerCase()})${extra} — ${h(a.desc)}`,a.heal?'lg-heal':'lg-hit');updPanel();save()}
function castSpell(lvl){if(!isPlayer())return;const t=myTok();if(!t)return;
const c=state.combat;
if(!c.started)return toast('Бой ещё не начат.');
if(c.over)return toast('Бой окончен.');
const cur=curTok();if(!cur||cur.id!==t.id)return toast('Сейчас не ваш ход.');
if(t.act.a)return toast('Действие уже потрачено.');
if(+lvl>0){const ri=t.res.findIndex(r=>r.n===`Ячейки ${lvl} круга`);
if(ri<0)return toast('Нет ячеек этого круга.');
if(t.res[ri].used>=t.res[ri].max)return toast('Ячейки этого круга исчерпаны.');
t.res[ri].used++}
t.act.a=true;animTok(t,'anim-act');
logLine(`${h(t.name)} творит заклинание ${lvl>0?lvl+' круга':'(заговор)'}`,'lg-hit');
toast('Заклинание сотворено. Мастер опишет эффект.');updPanel();save()}
function manualHp(kind){const t=tokById(UI.selected);if(!t)return;const v=Math.max(1,parseInt($('#cb-hpval')?.value)||0);
if(kind==='dmg'){logLine(`Мастер: ${h(t.name)} получает ${v} урона`,'lg-dmg');applyDamage(t,v)}
else{const real=Math.min(v,t.hpMax-t.hp);t.hp=Math.min(t.hpMax,t.hp+v);floatText(t,'+'+real,'ft-heal');logLine(`Мастер: ${h(t.name)} восстановлен на ${real} ХП`,'lg-heal');updToken(t)}
updPanel();save()}
function endTurn(){const c=state.combat;
if(!c.started)return toast('Бой не начат — нажмите «Начать бой».');
if(c.over)return toast('Бой окончен — сбросьте сцену.');
if(!c.order.length)return toast('В сцене нет участников.');
if(isPlayer()){const cur=curTok(),me=myTok();if(!cur||!me||cur.id!==me.id)return toast('Завершить ход можно только в свой ход.');}
for(let k=0;k<c.order.length;k++){c.turnIndex=(c.turnIndex+1)%c.order.length;if(c.turnIndex===0)c.round++;const t=tokById(c.order[c.turnIndex]);if(t&&t.hp>0){t.act={a:false,b:false,r:false};t.moveUsed=0;UI.selected=t.id;UI.target=null;logLine(`Ход: ${h(t.name)}`,'lg-turn');break}}
updTokens();updInit();updPanel();save()}
function startCombat(){const c=state.combat;
if(!c.tokens.length)return toast('Сначала добавьте участников в сцену.');
c.started=true;c.over=null;c.round=1;resortOrder();c.turnIndex=0;
c.tokens.forEach(t=>{t.act={a:false,b:false,r:false};t.moveUsed=0});
const t=curTok();if(t)UI.selected=t.id;
logLine(`— Бой начался: ${h(c.name)} —`,'lg-round');if(t)logLine(`Ход: ${h(t.name)}`,'lg-turn');
render();toast('Бой начался. Раунд 1.');save()}
function resetCombat(){const c=state.combat;
c.tokens.forEach(t=>{t.hp=t.hpMax;t.moveUsed=0;t.act={a:false,b:false,r:false};(t.res||[]).forEach(r=>r.used=0)});
c.round=1;c.turnIndex=0;c.over=null;c.started=false;
c.log=[{t:'Сцена сброшена. Подготовка к бою.',c:'lg-move'}];
UI.selected=c.order[0]||c.tokens[0]?.id||null;UI.target=null;
render();toast('Сцена сброшена: ХП восстановлены, бой не начат.');save()}
function cellFree(x,y){const m=M();if(x<0||y<0||x>=m.cols||y>=m.rows)return false;if(blocked(cellAt(x,y)))return false;return!state.combat.tokens.some(t=>t.hp>0&&t.x===x&&t.y===y)}
function freeCell(){const m=M();for(let y=1;y<m.rows-1;y++)for(let x=1;x<m.cols-1;x++)if(cellFree(x,y))return{x,y};for(let y=0;y<m.rows;y++)for(let x=0;x<m.cols;x++)if(cellFree(x,y))return{x,y};return null}
function reachSet(t){const m=M(),rem=Math.floor(Math.max(0,t.speed-t.moveUsed)/5),set=new Set();for(let y=0;y<m.rows;y++)for(let x=0;x<m.cols;x++){const d=Math.max(Math.abs(x-t.x),Math.abs(y-t.y));if(d>0&&d<=rem&&cellFree(x,y))set.add(x+','+y)}return set}
function moveToken(t,x,y){const cost=Math.max(Math.abs(x-t.x),Math.abs(y-t.y))*5;if(cost===0)return;
if(cost>t.speed-t.moveUsed){shakeTok(t);toast('Не хватает скорости — сбросьте передвижение или завершите ход.');return}
t.x=x;t.y=y;t.moveUsed+=cost;updToken(t);updPanel();logLine(`${h(t.name)} перемещается на ${cost} фт`,'lg-move');save()}
function relocateTokens(){const m=M();const placed=[];
state.combat.tokens.forEach(t=>{
const ok=t.x>=0&&t.y>=0&&t.x<m.cols&&t.y<m.rows&&!blocked(cellAt(t.x,t.y))&&!placed.some(p=>p.x===t.x&&p.y===t.y);
if(!ok){const c=freeCell();if(c){t.x=c.x;t.y=c.y}else{t.x=clamp(t.x,0,m.cols-1);t.y=clamp(t.y,0,m.rows-1)}}
placed.push({x:t.x,y:t.y})})}
function resizeMap(cols,rows){const m=M();const old=m.grid;const nc=clamp(cols|0,8,26),nr=clamp(rows|0,6,18);
const ng=[];for(let y=0;y<nr;y++){let row=String(old[y]||'');row=row.length<nc?row.padEnd(nc,'.'):row.slice(0,nc);ng.push(row)}
m.cols=nc;m.rows=nr;m.grid=ng;normalizeMap();relocateTokens();render();toast(`Карта сцены: ${nc}×${nr}.`);save()}
function paintCell(x,y){const ch=UI.mapBrush;setCell(x,y,ch);
const el=$(`#board .cell[data-x="${x}"][data-y="${y}"]`);if(el)el.className=cellClass(ch,x,y);
if(blocked(ch)){const t=state.combat.tokens.find(t=>t.x===x&&t.y===y);if(t){const c=freeCell();if(c){t.x=c.x;t.y=c.y;updToken(t);logLine(`${h(t.name)} вытеснен с клетки препятствия`,'lg-move')}}}
save()}
function refreshTokenFromSource(t){const r=refOf(t);if(!r)return false;
const keep={};(t.res||[]).forEach(x=>keep[x.n]=x.used);
if(t.ref.startsWith('char:')){const c=r;t.name=c.name;t.portrait={...c.portrait};t.speed=c.speed;t.ac=c.ac;t.hpMax=c.hpMax;t.hp=clamp(t.hp,0,c.hpMax);
t.abilities=JSON.parse(JSON.stringify(c.combat.abilities));t.res=JSON.parse(JSON.stringify(c.combat.res));t.res.forEach(x=>{if(keep[x.n]!=null)x.used=Math.min(keep[x.n],x.max)})}
else{const b=r;t.name=b.name;t.portrait={...b.portrait};t.speed=b.speed;t.ac=b.ac;t.hpMax=b.hpMax;t.hp=clamp(t.hp,0,b.hpMax);
const res=[],abs=[];b.traits.forEach(tr=>{if(tr.cost){let ri=null;if(tr.uses>0){ri=res.length;res.push({n:tr.n,used:Math.min(keep[tr.n]||0,tr.uses),max:tr.uses})}abs.push({n:tr.n,cost:tr.cost,desc:tr.desc,res:ri})}});
t.res=res;t.abilities=abs}
return true}
function addParticipant(refStr,init,hp,count,name,side){
const[k,id]=refStr.split(':');const src=k==='best'?bestById(id):charById(id);if(!src)return toast('Карточка не найдена.','danger');
let added=0;
for(let n=0;n<count;n++){const cell=freeCell();if(!cell){toast('На поле нет свободных клеток.');break}
const tid=uid('k');
const base=k==='best'?tokenFromBest(id,tid,init,cell.x,cell.y):tokenFromChar(id,tid,init,cell.x,cell.y);
refreshTokenFromSource(base);
base.hp=(hp!=null&&!isNaN(hp))?clamp(hp,0,base.hpMax):src.hpCur;
base.name=name?(count>1?name+' '+(n+1):name):src.name;
if(side)base.side=side;
base.init=init;state.combat.tokens.push(base);state.combat.order.push(tid);added++;
logLine(`Мастер вводит в сцену: ${h(base.name)} (иниц. ${init})`,'lg-turn')}
if(added){resortOrder();if(!state.combat.started)UI.selected=state.combat.order[0];render();toast(`Добавлено участников: ${added}.`);save()}}
function removeToken(id){
const c=state.combat;const t=tokById(id);if(!t)return;
const curId=c.order[c.turnIndex];
c.tokens=c.tokens.filter(x=>x.id!==id);c.order=c.order.filter(x=>x!==id);
const i=c.order.indexOf(curId);c.turnIndex=i>=0?i:0;
if(UI.selected===id)UI.selected=c.order[c.turnIndex]||c.tokens[0]?.id||null;
if(UI.target===id)UI.target=null;
logLine(`Мастер убирает из сцены: ${h(t.name)}`,'lg-move');
checkEnd();render();toast(`${h(t.name)} удалён из сцены.`);save()}
function turnHere(id){const c=state.combat;const i=c.order.indexOf(id);if(i<0)return;const t=tokById(id);if(!t)return;
if(!c.started)c.started=true;
c.turnIndex=i;t.act={a:false,b:false,r:false};t.moveUsed=0;UI.selected=id;c.over=null;
logLine(`Мастер передаёт ход вне очереди: ${h(t.name)}`,'lg-turn');
updTokens();updInit();updPanel();updOver();toast(`Ход передан: ${h(t.name)}.`);save()}
function syncToken(t){if(!refreshTokenFromSource(t))return toast('Карточка-источник не найдена.','danger');
logLine(`Мастер синхронизировал статблок: ${h(t.name)}`,'lg-move');
updToken(t);updPanel();toast(`Статблок «${h(t.name)}» обновлён из карточки.`);save()}
function openTokenSheet(t){const r=refOf(t);if(!r)return;
if(t.ref.startsWith('char:')){openModal({title:'Лист персонажа — редактирование',size:940,body:sheetHTML(r),footer:`<span class="muted" style="font-size:10px">Все правки сохраняются сразу</span><button class="tbtn primary" data-act="modal-close">${ic('check')} Готово</button>`});recalcSheet($('#modal-root [data-sheet]'),r)}
else openBest(r.id,false)}
function switchScene(id){const s=state.scenes.find(x=>x.id===id);if(!s)return;
state.activeScene=id;state.combat=s;normalizeMap();
UI.selected=s.order[s.turnIndex]||s.tokens[0]?.id||null;UI.target=null;UI.mapEdit=false;
render();save();toast(`Сцена: ${h(s.name)}`)}
let DRAG=null,PAINT=false;
document.addEventListener('pointerdown',e=>{
if(!isPlayer()&&UI.mapEdit){const cell=e.target.closest('#board .cell');if(cell){PAINT=true;paintCell(+cell.dataset.x,+cell.dataset.y);UI.suppressClick=Date.now()+250;return}}
const el=e.target.closest('.token');if(!el||e.button>0)return;const t=tokById(el.dataset.id);if(!t)return;const cur=curTok();
let canMove=!state.combat.over&&t.hp>0;
if(isPlayer())canMove=canMove&&state.combat.started&&!!cur&&cur.id===t.id&&t.ref==='char:'+myChar().id;
DRAG={t,el,moved:false,isCur:canMove,sx:e.clientX,sy:e.clientY,reach:null,cells:null,hover:null,hinted:false};
if(DRAG.isCur){DRAG.reach=reachSet(t);DRAG.cells={};$$('#board .cell').forEach(c=>{const k=c.dataset.x+','+c.dataset.y;if(DRAG.reach.has(k)){c.classList.add('reach');DRAG.cells[k]=c}})}
try{el.setPointerCapture(e.pointerId)}catch(_){}});
window.addEventListener('pointermove',e=>{
if(PAINT&&!isPlayer()&&UI.mapEdit){const el=document.elementFromPoint(e.clientX,e.clientY);const cell=el&&el.closest&&el.closest('#board .cell');
if(cell)paintCell(+cell.dataset.x,+cell.dataset.y);return}
if(!DRAG)return;const dx=e.clientX-DRAG.sx,dy=e.clientY-DRAG.sy;
if(!DRAG.moved&&Math.hypot(dx,dy)<6)return;
if(!DRAG.isCur){if(!DRAG.hinted){DRAG.hinted=true;toast(isPlayer()?'Вы двигаете только свою фишку и только в свой ход.':'Фишка повержена или бой окончен.')}return}
DRAG.moved=true;DRAG.el.classList.add('dragging');const b=$('#board');if(!b)return;const r=b.getBoundingClientRect(),m=M();
DRAG.el.style.left=clamp((e.clientX-r.left)/r.width*100,2,98)+'%';DRAG.el.style.top=clamp((e.clientY-r.top)/r.height*100,3,97)+'%';
const cx=clamp(Math.floor((e.clientX-r.left)/r.width*m.cols),0,m.cols-1),cy=clamp(Math.floor((e.clientY-r.top)/r.height*m.rows),0,m.rows-1),k=cx+','+cy;
if(DRAG.hover&&DRAG.hover!==k){const prev=DRAG.cells[DRAG.hover];if(prev)prev.classList.remove('drop-ok');const bad=$('#board .cell.drop-bad');if(bad)bad.classList.remove('drop-bad')}
DRAG.hover=k;const cell=DRAG.cells[k];
if(cell)cell.classList.add('drop-ok');else{const bad=$(`#board .cell[data-x="${cx}"][data-y="${cy}"]`);if(bad&&!blocked(cellAt(cx,cy)))bad.classList.add('drop-bad')}});
window.addEventListener('pointerup',e=>{
if(PAINT){PAINT=false;return}
if(!DRAG)return;const D=DRAG;DRAG=null;
$$('#board .cell').forEach(c=>c.classList.remove('reach','drop-ok','drop-bad'));D.el.classList.remove('dragging');
if(D.moved&&D.isCur){UI.suppressClick=Date.now()+300;const b=$('#board'),r=b.getBoundingClientRect(),m=M();
const cx=clamp(Math.floor((e.clientX-r.left)/r.width*m.cols),0,m.cols-1),cy=clamp(Math.floor((e.clientY-r.top)/r.height*m.rows),0,m.rows-1);
if(D.reach&&D.reach.has(cx+','+cy)){moveToken(D.t,cx,cy);UI.selected=D.t.id;updTokens()}else{updToken(D.t);if(cellFree(cx,cy))toast('Слишком далеко для оставшейся скорости.')}}});
window.addEventListener('pointercancel',()=>{PAINT=false;if(DRAG){const D=DRAG;DRAG=null;$$('#board .cell').forEach(c=>c.classList.remove('reach','drop-ok','drop-bad'));D.el.classList.remove('dragging');updToken(D.t)}});
/* ================= bind ================= */
function resolve(path){const seg=path.split('.');const roots={chars:state.chars,best:state.bestiary,shop:state.shops,prog:state.progress,quests:state.quests,factions:state.factions,tok:state.combat.tokens};
let cur=roots[seg[0]];if(cur===undefined)return null;
for(let i=1;i<seg.length-1;i++){const s=seg[i];cur=Array.isArray(cur)?(/^\d+$/.test(s)?cur[+s]:cur.find(o=>o.id===s)):cur[s];if(cur===undefined)return null}
return{parent:cur,key:seg[seg.length-1]}}
function setBind(input){const path=input.dataset.bind,r=resolve(path);if(!r)return;let v;const ty=input.dataset.type;
if(ty==='bool')v=input.checked;
else if(ty==='num'){v=parseFloat(input.value)||0;if(input.min!=='')v=Math.max(parseFloat(input.min),v);if(input.max!=='')v=Math.min(parseFloat(input.max),v);input.value=v}
else v=input.value;
r.parent[r.key]=v;afterBind(path,input)}
function afterBind(path,input){const seg=path.split('.');
if(seg[0]==='chars'){const c=charById(seg[1]);if(!c)return;const last=seg[seg.length-1];
c.hpMax=Math.max(1,c.hpMax);c.hpCur=clamp(c.hpCur,0,c.hpMax);c.hpTemp=Math.max(0,c.hpTemp);
if(last==='shield')c.ac=Math.max(0,c.ac+(input.checked?2:-2));
recalcSheet(input.closest('[data-sheet]'),c);
state.scenes.forEach(sc=>sc.tokens.filter(t=>t.ref==='char:'+c.id).forEach(t=>{if(last==='name')t.name=c.name}));updTokens()}
else if(seg[0]==='tok'){const t=tokById(seg[1]);if(!t)return;const last=seg[seg.length-1];
t.hpMax=Math.max(1,t.hpMax);t.hp=clamp(t.hp,0,t.hpMax);t.ac=Math.max(0,t.ac);t.speed=Math.max(0,t.speed);
if(last==='init')resortOrder();
updToken(t);updInit();updPanel();checkEnd()}
else if(seg[0]==='best'){const b=bestById(seg[1]);if(!b)return;b.hpMax=Math.max(1,b.hpMax);b.hpCur=clamp(b.hpCur,0,b.hpMax);
$$('[data-bmod]').forEach(el=>el.textContent=fm(mod(b.abilities[el.dataset.bmod])));
const last=seg[seg.length-1];
if(last==='icon'){const sg=$('#best-sigil');if(sg&&!b.img)sg.innerHTML=ic(b.portrait.icon)}
state.scenes.forEach(sc=>sc.tokens.filter(t=>t.ref==='best:'+b.id).forEach(t=>{if(last==='name')t.name=b.name;if(last==='icon')t.portrait={...b.portrait}}));updTokens()}
else if(seg[0]==='shop'){const s=shopById(seg[1]);if(!s)return;const it=s.items.find(i=>i.id===seg[3]);if(!it)return;
it.total=Math.max(0,Math.round(it.total));it.avail=clamp(Math.round(it.avail),0,it.total);it.price=Math.max(0,it.price);
const row=$(`[data-row="${it.id}"]`);
if(row){const av=$(`input[data-bind="shop.${s.id}.items.${it.id}.avail"]`,row);if(av){av.value=it.avail;av.max=it.total}
const to=$(`input[data-bind="shop.${s.id}.items.${it.id}.total"]`,row);if(to)to.value=it.total;
row.classList.toggle('out',it.avail===0);
const badge=$('.stock-badge',row),name=$('.iname',row);
if(it.avail===0&&!badge)name.insertAdjacentHTML('beforeend',' <span class="stock-badge">нет в наличии</span>');
if(it.avail>0&&badge)badge.remove()}
const agg=$('#pool-agg');if(agg)agg.innerHTML=shopAgg(s)}
else if(seg[0]==='quests'){const q=questById(seg[1]);if(!q)return;const last=seg[seg.length-1];
if(last==='title'&&q.kind==='main'&&q.scope==='common')state.progress.main.name=q.title;
if(last==='kind'||last==='scope'){if(q.scope==='common')q.charIds=[];if(q.scope==='personal'&&(!q.charIds||!q.charIds.length))q.charIds=[state.chars[0].id];render();save();return}
refreshQuestList();refreshQuestPreview();refreshPlayerSide();
if(last==='secretHidden')toast(q.secretHidden?'Заметки мастера скрыты от игроков.':'Заметки мастера видны игрокам.')}
else if(seg[0]==='factions'){const f=facById(seg[1]);if(!f)return;const last=seg[seg.length-1];
if(last==='known'){toast(f.known?`Фракция «${h(f.name)}» открыта игрокам.`:`Фракция «${h(f.name)}» скрыта от игроков.`);render()}
else{const item=$(`.fac-item[data-id="${f.id}"] b`);if(item&&last==='name')item.textContent=f.name}}
save()}
function readImg(file,cb){if(!file)return;if(!file.type.startsWith('image/'))return toast('Нужен файл изображения.');
const r=new FileReader();r.onload=()=>cb(r.result);r.readAsDataURL(file)}
document.addEventListener('change',e=>{const el=e.target;
if(el.matches('[data-imgtmp]')){readImg(el.files[0],img=>{UI.tmp[el.dataset.imgtmp]=img;
const lab=el.closest('.imgpick');if(lab)lab.innerHTML=`<img src="${img}" alt="">`+el.outerHTML;toast('Картинка загружена.')});return}
if(el.matches('[data-imgfor]')){readImg(el.files[0],img=>{const path=el.dataset.imgfor,seg=path.split('.');let obj=null;
if(seg[0]==='shop'){const s=shopById(seg[1]);obj=s&&s.items.find(i=>i.id===seg[2])}
else{const roots={best:state.bestiary,factions:state.factions,quests:state.quests,events:state.events.list,chars:state.chars};obj=(roots[seg[0]]||[]).find(o=>o.id===seg[1])}
if(!obj)return;obj.img=img;
const lab=el.closest('.imgpick');if(lab)lab.innerHTML=`<img src="${img}" alt="">`+el.outerHTML;
if(seg[0]==='best'){const sg=$('#best-sigil');if(sg)sg.innerHTML=`<img src="${img}" alt="">`;updTokens();updInit();updPanel()}
if(seg[0]==='quests')refreshQuestList();
if(!el.closest('.modal-body'))render();
save();toast('Изображение загружено.')});return}
if(el.matches('[data-portrait]')){readImg(el.files[0],img=>{const c=charById(el.dataset.portrait);if(!c)return;c.img=img;
const box=$(`[data-portrait-box="${c.id}"]`);if(box)box.innerHTML=`<img src="${img}" alt="">`+el.outerHTML;
updTokens();updInit();updPanel();save();toast('Портрет загружен.');
if(!el.closest('.modal-body'))render()});return}
if(el.id==='item-file'){readImg(el.files[0],img=>{UI.itemImg=img;const dz=$('#dz-preview');if(dz)dz.innerHTML=`<img src="${img}" alt="">`;toast('Картинка загружена.')});return}
if(el.id==='qf-scope'){const f=$('#qf-chars');if(f)f.style.display=el.value==='personal'?'':'none';return}
if(el.matches('[data-scene]')){switchScene(el.value);return}
if(el.matches('[data-qplay]')){const q=questById(el.dataset.id);if(q){q.status=el.checked?'active':'cancelled';refreshPlayerSide();save()}return}
if(el.matches('[data-target]')){UI.target=el.value||null;return}
if(el.matches('[data-voidquest]')){const ent=voidEnt(el.dataset.ent),id=el.dataset.voidquest;
ent.quests=el.checked?[...new Set([...ent.quests,id])]:ent.quests.filter(x=>x!==id);save();return}
if(el.matches('[data-save]')){const c=charById(el.dataset.char),ab=el.dataset.save;
c.saveProfs=el.checked?[...new Set([...c.saveProfs,ab])]:c.saveProfs.filter(x=>x!==ab);
recalcSheet(el.closest('[data-sheet]'),c);save();return}
if(el.matches('[data-bind]'))setBind(el)});
document.addEventListener('input',e=>{const el=e.target;
if(el.matches('[data-range]')){const k=el.dataset.range,v=+el.value;state.progress.main[k]=v;
const wrap=el.closest('.rng');if(wrap)wrap.style.setProperty('--p',v+'%');
const out=$('#out-'+k);if(out)out.textContent=v+'%';
const d=$('#pv-delta');if(d)d.innerHTML=deltaText();
const pv=$('#pv');if(pv)pv.innerHTML=previewHTML();save();return}
if(el.matches('[data-voidpct]')){const ent=voidEnt(el.dataset.voidpct),v=+el.value;ent.pct=v;
const wrap=el.closest('.rng');if(wrap)wrap.style.setProperty('--p',v+'%');
const out=$('[data-vout]',wrap.parentElement);if(out)out.textContent=v+'%';
const chip=$('#screen .blk-head .chip.red');if(chip)chip.textContent='заражение '+v+'%';
save();return}});
document.addEventListener('click',e=>{
const sk=e.target.closest('input[data-skill]');
if(sk){e.preventDefault();const c=charById(sk.dataset.char),n=sk.dataset.skill;
if(c.expertise.includes(n)){c.expertise=c.expertise.filter(x=>x!==n);c.skillProfs=c.skillProfs.filter(x=>x!==n)}
else if(c.skillProfs.includes(n))c.expertise.push(n);
else c.skillProfs.push(n);
const pr=c.skillProfs.includes(n),ex=c.expertise.includes(n);
sk.checked=pr||ex;sk.classList.toggle('expertise',ex);
recalcSheet(sk.closest('[data-sheet]'),c);save();return}
const ex=e.target.closest('input[data-exh]');
if(ex){const c=charById(ex.dataset.char);const boxes=$$(`input[data-exh][data-char="${c.id}"]`);
const level=boxes.indexOf(ex)+(ex.checked?1:0);const delta=level-(c.exh||0);
if(delta){c.speed=Math.max(0,c.speed-5*delta);c.init=(c.init||0)-2*delta}
c.exh=level;boxes.forEach((b,i)=>b.checked=i<level);
const root=ex.closest('[data-sheet]');recalcSheet(root,c);
const sp=$(`[data-bind="chars.${c.id}.speed"]`,root);if(sp)sp.value=c.speed;
const ini=$(`[data-bind="chars.${c.id}.init"]`,root);if(ini)ini.value=c.init;
if(level===6)toast('Истощение 6/6 — персонаж погибает.','danger');
else if(level>0)toast('Истощение '+level+'/6: −'+(level*2)+' к d20-броскам, скорость −'+(level*5)+' фут.');
else toast('Истощение снято.');
save();return}
});
/* ================= бестиарий ================= */
function bestAtkRows(b){return b.attacks.map((a,i)=>`<tr><td><input data-bind="best.${b.id}.attacks.${i}.name" value="${h(a.name)}"></td><td><input data-bind="best.${b.id}.attacks.${i}.bonus" value="${h(a.bonus)}"></td><td><input data-bind="best.${b.id}.attacks.${i}.dmg" value="${h(a.dmg)}"></td><td class="del"><button data-act="batk-del" data-id="${b.id}" data-i="${i}">×</button></td></tr>`).join('')}
function bestTraitRows(b){return b.traits.map((t,i)=>`<tr><td><input data-bind="best.${b.id}.traits.${i}.n" value="${h(t.n)}"></td><td><input data-bind="best.${b.id}.traits.${i}.desc" value="${h(t.desc)}"></td>
<td><select data-bind="best.${b.id}.traits.${i}.cost" style="width:100%;height:25px;border:0;background:transparent;color:var(--bright);font-size:9.5px"><option value="" ${t.cost===''?'selected':''}>пассив.</option><option value="a" ${t.cost==='a'?'selected':''}>действие</option><option value="b" ${t.cost==='b'?'selected':''}>бонус</option><option value="r" ${t.cost==='r'?'selected':''}>реакция</option></select></td>
<td><input type="number" min="0" max="9" data-type="num" data-bind="best.${b.id}.traits.${i}.uses" value="${t.uses}"></td><td class="del"><button data-act="btrait-del" data-id="${b.id}" data-i="${i}">×</button></td></tr>`).join('')}
function bestTabBody(b){
const abil=AB.map(a=>`<div class="babil"><label>${a.n.slice(0,3)}</label><input type="number" min="1" max="30" data-type="num" data-bind="best.${b.id}.abilities.${a.id}" value="${b.abilities[a.id]}"><div class="mod" data-bmod="${a.id}">${fm(mod(b.abilities[a.id]))}</div></div>`).join('');
return`<div class="bstat-grid">
<div class="field"><span class="lbl">Тип</span><input class="inp" data-bind="best.${b.id}.type" value="${h(b.type)}"></div>
<div class="field"><span class="lbl">Скорость, фт</span><input class="inp" type="number" min="0" step="5" data-type="num" data-bind="best.${b.id}.speed" value="${b.speed}"></div>
<div class="field"><span class="lbl">КД</span><input class="inp" type="number" min="1" data-type="num" data-bind="best.${b.id}.ac" value="${b.ac}"></div>
<div class="field"><span class="lbl">ХП сейчас</span><input class="inp" type="number" min="0" data-type="num" data-bind="best.${b.id}.hpCur" value="${b.hpCur}"></div>
<div class="field"><span class="lbl">ХП макс</span><input class="inp" type="number" min="1" data-type="num" data-bind="best.${b.id}.hpMax" value="${b.hpMax}"></div></div>
<span class="lbl" style="margin-bottom:5px">Характеристики</span><div class="babil-grid">${abil}</div>
<span class="lbl" style="margin-bottom:5px">Атаки</span>
<div class="tbl-scroll"><table class="tbl weapons"><thead><tr><th>Название</th><th>Бонус</th><th>Урон</th><th></th></tr></thead><tbody id="batk-list">${bestAtkRows(b)}</tbody></table></div>
<button class="tbtn sm" data-act="batk-add" data-id="${b.id}" style="margin:6px 0 12px">${ic('plus')} Атака</button>
<span class="lbl" style="margin-bottom:5px">Способности и умения · стоимость и заряды</span>
<div class="tbl-scroll"><table class="tbl"><thead><tr><th style="width:24%">Название</th><th>Описание</th><th style="width:90px">Стоимость</th><th style="width:52px">Заряды</th><th style="width:24px"></th></tr></thead><tbody id="btrait-list">${bestTraitRows(b)}</tbody></table></div>
<button class="tbtn sm" data-act="btrait-add" data-id="${b.id}" style="margin:6px 0 12px">${ic('plus')} Способность</button>
<div class="field" style="margin-bottom:10px"><span class="lbl">Тайны и заметки мастера · не видны игрокам</span><textarea data-bind="best.${b.id}.fullDesc" spellcheck="false">${h(b.fullDesc)}</textarea></div>
<div class="field"><span class="lbl">Описание для игроков</span><textarea data-bind="best.${b.id}.publicDesc" spellcheck="false">${h(b.publicDesc)}</textarea></div>`}
function openBest(id,isNew){const b=bestById(id);if(!b)return;UI.bestId=id;
const icons=['ghost','wolf','skull','witch','feather','mug','staff','sword'];
openModal({title:isNew?'Новая карточка — редактирование':'Редактирование: '+b.name,size:900,
body:`<div class="best-grid"><div class="best-left">
<span class="ava" id="best-sigil" style="width:100%;aspect-ratio:1">${b.img?`<img src="${b.img}" alt="">`:ic(b.portrait.icon)}</span>
<div style="display:flex;gap:8px;align-items:center">${imgPick('best.'+b.id,b.img,64)}<span class="muted" style="font-size:10px">Картинка моба / НПС.<br>Клик по рамке — загрузить.</span></div>
<div class="field"><span class="lbl">Сигил (если нет картинки)</span><select class="inp" data-bind="best.${b.id}.portrait.icon">${icons.map(i=>`<option value="${i}" ${b.portrait.icon===i?'selected':''}>${({ghost:'Призрак',wolf:'Волк',skull:'Череп',witch:'Ведьма',feather:'Перо',mug:'Кружка',staff:'Посох',sword:'Клинок'})[i]}</option>`).join('')}</select></div>
<div class="field"><span class="lbl">Кто это</span><select class="inp" data-bind="best.${b.id}.kind"><option ${b.kind==='Существо'?'selected':''}>Существо</option><option ${b.kind==='НПС'?'selected':''}>НПС</option></select></div>
<div class="field"><span class="lbl">Опасность (CR)</span><input class="inp num" data-bind="best.${b.id}.cr" value="${h(b.cr)}"></div>
</div>
<div style="min-width:0"><input class="q-title" data-bind="best.${b.id}.name" value="${h(b.name)}" ${isNew?'autofocus':''}>
<div id="best-tabbody">${bestTabBody(b)}</div></div></div>`,
footer:`<button class="tbtn" data-act="best-to-combat" data-id="${b.id}">${ic('swords')} В текущую сцену</button><span class="muted" style="font-size:10px">Правки сохраняются сразу</span><button class="tbtn primary" data-act="modal-close">${ic('check')} Готово</button>`})}
/* ================= формы ================= */
function openRoomForm(){openModal({title:'Создать комнату',size:460,
body:`<form data-form="room"><div class="form-grid">
<div class="field full"><span class="lbl">Название кампании</span><input class="inp" name="name" required maxlength="60" placeholder="Например: Ночь длинных ножей" autofocus></div>
<div class="field"><span class="lbl">Система</span><select class="inp" name="system"><option>D&D 5e</option><option>Pathfinder 2e</option><option>Своя система</option></select></div>
<div class="field"><span class="lbl">Игроков</span><input class="inp num" type="number" name="players" min="1" max="8" value="4"></div></div></form>`,
footer:`<span class="muted" style="font-size:10px">Комната появится в зале</span><button class="tbtn primary" type="submit">${ic('plus')} Создать</button>`})}
function guessIcon(n){n=n.toLowerCase();if(/зель|масл|яд|эликс/.test(n))return'flask';if(/меч|топор|кинжал|рапир|лук|арбалет|молот|копь/.test(n))return'sword';if(/щит|доспех|кольчуг|шлем|лат/.test(n))return'shield';if(/свиток|книг|чернил|фолиант/.test(n))return'scroll';if(/верёв|крюк|рацион|мешок|бурдюк|трут|спальн/.test(n))return'box';return'coins'}
function openItemForm(shopId,itemId){
const s=shopById(shopId||UI.shopTpl);if(!s)return toast('Лавка не найдена.','danger');
const it=itemId?s.items.find(i=>i.id===itemId):null;
UI.itemImg=it?it.img:null;
openModal({title:it?`Редактировать товар — ${it.name}`:`Новый товар — ${s.name}`,size:560,
body:`<form data-form="item"><input type="hidden" name="shopId" value="${s.id}"><input type="hidden" name="itemId" value="${it?it.id:''}">
<label class="dropzone" id="dropzone"><input type="file" id="item-file" accept="image/*"><span id="dz-preview">${UI.itemImg?`<img src="${UI.itemImg}" alt="">`:`${ic('upload')}<b style="display:block;font-size:12px">Загрузить картинку товара</b><span class="muted">клик или перетащите файл</span>`}</span></label>
<div class="form-grid">
<div class="field full"><span class="lbl">Название</span><input class="inp" name="name" required maxlength="60" value="${h(it?.name||'')}" placeholder="Например: Зелье лазания"></div>
<div class="field full"><span class="lbl">Описание</span><textarea name="desc" rows="2" placeholder="Что делает, как пахнет, чем опасно…">${h(it?.desc||'')}</textarea></div>
<div class="field"><span class="lbl">Цена, зм</span><input class="inp num" type="number" name="price" min="0" step="0.5" value="${it?it.price:10}"></div>
<div class="field"><span class="lbl">Доступно / всего</span><div style="display:flex;gap:6px;align-items:center"><input class="inp num" type="number" name="avail" min="0" value="${it?it.avail:3}" style="width:64px"><span class="muted">из</span><input class="inp num" type="number" name="total" min="0" value="${it?it.total:3}" style="width:64px"></div></div>
</div></form>`,
footer:`<span class="muted" style="font-size:10px">${it?'Правки применятся сразу':'Товар попадёт в пул лавки'}</span><button class="tbtn primary" type="submit">${ic('check')} ${it?'Сохранить':'Добавить в лавку'}</button>`})}
function openEventForm(evId){const ev=evId?state.events.list.find(x=>x.id===evId):null;UI.tmp.event=null;
openModal({title:ev?`Редактировать событие — ${ev.title}`:'Новое событие в пул',size:520,
body:`<form data-form="event"><input type="hidden" name="evId" value="${ev?ev.id:''}">
<div class="form-grid">
<div class="field full"><span class="lbl">Категория</span><select class="inp" name="cat">${state.events.cats.map(c=>`<option value="${c.id}" ${ev&&ev.cat===c.id?'selected':''}>${h(c.name)}</option>`).join('')}</select></div>
<div class="field full"><span class="lbl">Название события</span><input class="inp" name="title" required maxlength="70" value="${h(ev?.title||'')}" placeholder="Например: Ворон на плече"></div>
<div class="field full"><span class="lbl">Описание</span><textarea name="desc" rows="3" required placeholder="Что происходит и что это значит для отряда…">${h(ev?.desc||'')}</textarea></div>
<div class="field full"><span class="lbl">Картинка события</span>${ev?imgPick('events.'+ev.id,ev.img,72):tmpPick('event',72)}</div>
</div></form>`,
footer:`<span class="muted" style="font-size:10px">${ev?'Правки применятся сразу':'Событие сразу можно вызвать'}</span><button class="tbtn primary" type="submit">${ic('check')} ${ev?'Сохранить':'Добавить событие'}</button>`})}
function qfTaskRow(v=''){return`<div class="qf-task"><input class="inp" name="task" maxlength="90" value="${h(v)}" placeholder="Что нужно сделать…"><button type="button" class="tbtn sm danger" data-act="qf-task-del">×</button></div>`}
function openQuestForm(){UI.tmp.quest=null;
openModal({title:'Создание квеста',size:640,
body:`<form data-form="quest"><div class="form-grid">
<div class="field full"><span class="lbl">Название квеста</span><input class="inp" name="title" required maxlength="80" placeholder="Например: Колокол под водой" autofocus></div>
<div class="field full"><span class="lbl">Квестодатель</span><input class="inp" name="giver" maxlength="60" placeholder="Кто выдаёт задание"></div>
<div class="field"><span class="lbl">Страна</span><input class="inp" name="country" maxlength="40" value="Вестмарш"></div>
<div class="field"><span class="lbl">Город</span><input class="inp" name="city" maxlength="40" placeholder="Ольховый Дол"></div>
<div class="field full"><span class="lbl">Задания квеста</span><div id="qf-tasks">${qfTaskRow()}${qfTaskRow()}</div><button type="button" class="tbtn sm" data-act="qf-task-add">${ic('plus')} Добавить задание</button></div>
<div class="field full"><span class="lbl">Открытое для игроков описание</span><textarea name="publicDesc" rows="3" placeholder="Что игроки узнают сразу…"></textarea></div>
<div class="field full"><span class="lbl">Скрытое от игроков описание</span><textarea name="secretDesc" rows="3" placeholder="Правда, twist, заметки мастера…"></textarea></div>
<div class="field"><span class="lbl">Пометка · охват</span><select class="inp" name="scope" id="qf-scope"><option value="common">Общий квест</option><option value="personal">Личный квест</option></select></div>
<div class="field"><span class="lbl">Пометка · тип</span><select class="inp" name="kind"><option value="side">Побочный</option><option value="main">Основной</option></select></div>
<div class="field full" id="qf-chars" style="display:none"><span class="lbl">Кому выдать личный квест</span><div class="char-pick">${state.chars.map(c=>`<label>${ava(c.portrait.icon,'',c.img)}<input type="checkbox" name="char" value="${c.id}"><span>${h(c.name)}</span></label>`).join('')}</div></div>
<div class="field full"><span class="lbl">Картинка квеста</span>${tmpPick('quest',72)}</div>
<div class="field full"><label class="switch"><input type="checkbox" name="issued" checked><i></i><b>Сразу выдать квест игрокам</b></label></div>
</div></form>`,
footer:`<span class="muted" style="font-size:10px">Квест появится в перечне слева</span><button class="tbtn primary" type="submit">${ic('plus')} Создать квест</button>`})}
function openFactionForm(){UI.tmp.faction=null;
openModal({title:'Создание фракции',size:640,
body:`<form data-form="faction"><div class="form-grid">
<div class="field full"><span class="lbl">Название фракции</span><input class="inp" name="name" required maxlength="70" placeholder="Например: Орден Святой Агнессы" autofocus></div>
<div class="field"><span class="lbl">Страна обитания</span><input class="inp" name="country" maxlength="40" value="Вестмарш"></div>
<div class="field"><span class="lbl">Город обитания</span><input class="inp" name="city" maxlength="40" placeholder="Ольховый Дол"></div>
<div class="field full"><span class="lbl">Информация · видят игроки, если открыта</span><textarea name="info" rows="3" placeholder="Что известно об этой фракции в мире…"></textarea></div>
<div class="field full"><span class="lbl">Цели · только мастер</span><textarea name="goals" rows="2" placeholder="Чего фракция добивается на самом деле…"></textarea></div>
<div class="field full"><span class="lbl">Эмблема фракции</span>${tmpPick('faction',72)}</div>
<div class="field full"><span class="lbl">Члены фракции · добавить НПС</span><div class="char-pick">${state.bestiary.map(b=>`<label>${ava(b.portrait.icon,'',b.img)}<input type="checkbox" name="member" value="${b.id}"><span>${h(b.name)}</span></label>`).join('')}</div></div>
<div class="field full"><label class="switch"><input type="checkbox" name="known"><i></i><b>Открытая для игроков фракция</b></label></div>
</div></form>`,
footer:`<span class="muted" style="font-size:10px">Фракция появится в перечне</span><button class="tbtn primary" type="submit">${ic('plus')} Создать фракцию</button>`})}
function openPoolForm(id){const p=id?state.void.pool.find(x=>x.id===id):null;UI.poolEdit=id||null;
openModal({title:p?'Изменить побочку пустоты':'Новая побочка пустоты',size:520,
body:`<form data-form="pool"><div class="form-grid">
<div class="field full"><span class="lbl">Название</span><input class="inp" name="title" required maxlength="70" value="${h(p?.title||'')}" placeholder="Например: Шёпот в костях" autofocus></div>
<div class="field full"><span class="lbl">Описание · что делает пустота с носителем</span><textarea name="desc" rows="4" required placeholder="Эффект, спасброски, условия…">${h(p?.desc||'')}</textarea></div>
</div></form>`,
footer:`<span class="muted" style="font-size:10px">${p?'Правки применятся сразу':'Побочка попадёт в пул'}</span><button class="tbtn primary" type="submit">${ic('check')} ${p?'Сохранить':'Добавить в пул'}</button>`})}
document.addEventListener('submit',e=>{const f=e.target;if(!f.dataset.form)return;e.preventDefault();const fd=new FormData(f);
const form=f.dataset.form;
if(form==='entry'){
const role=UI.entryRole;if(!role)return toast('Выберите: мастер или игрок.');
let charId=null;
if(role==='player'){charId=fd.get('char');if(!charId)return toast('Выберите, какой именно персонаж ваш.');}
state.session={role,charId};state.activeRoom=UI.entryRoom;
if(role==='master'){state.screen='combat';UI.selected=state.combat.order[state.combat.turnIndex]||state.combat.tokens[0]?.id||null}
else{state.playerScreen='combat';UI.selected=myTok()?.id||UI.selected}
closeModal();toast(role==='master'?'Вы вошли как мастер. Сцены боя под вашим контролем.':`Вы вошли как ${h(charById(charId).name)}. Бой и квесты доступны.`);save();return}
if(form==='room'){const name=(fd.get('name')||'').toString().trim();if(!name)return;
state.rooms.push({id:uid('r'),name,system:fd.get('system'),players:clamp(parseInt(fd.get('players'))||4,1,8),note:'Новая кампания — впереди первая сессия',status:'active'});
closeModal();toast(`Комната «${h(name)}» создана.`);save();return}
if(form==='scene-new'){const name=(fd.get('name')||'').toString().trim();if(!name)return;
const sc=makeScene(name,fd.get('kind'),parseInt(fd.get('cols'))||15,parseInt(fd.get('rows'))||9);
if(fd.get('copy')==='on'){sc.tokens=JSON.parse(JSON.stringify(state.combat.tokens));sc.tokens.forEach(t=>t.id=uid('k'));
sc.order=sc.tokens.slice().sort((a,b)=>b.init-a.init).map(t=>t.id);sc.log=[{t:`Заготовка из сцены «${h(state.combat.name)}»: ${sc.tokens.length} фишек.`,c:'lg-move'}]}
state.scenes.push(sc);closeModal();switchScene(sc.id);toast(`Сцена «${h(name)}» создана.`);return}
if(form==='scene-rename'){const name=(fd.get('name')||'').toString().trim();if(!name)return;
state.combat.name=name;closeModal();toast('Сцена переименована.');save();return}
if(form==='combat-add'){const refStr=fd.get('ref');if(!refStr)return toast('Выберите участника.');
const init=parseInt(fd.get('init'))||rollDie(20);
const hpRaw=fd.get('hp');const hp=hpRaw===''?null:parseInt(hpRaw);const count=clamp(parseInt(fd.get('count'))||1,1,6);
const name=(fd.get('name')||'').toString().trim();const side=fd.get('side');
closeModal();addParticipant(refStr,init,hp,count,name,side);return}
if(form==='item'){const s=shopById(fd.get('shopId'));const name=(fd.get('name')||'').toString().trim();if(!name||!s)return;
const total=Math.max(0,parseInt(fd.get('total'))||0),avail=clamp(parseInt(fd.get('avail'))||0,0,total);
const itemId=(fd.get('itemId')||'').toString();
if(itemId){const it=s.items.find(i=>i.id===itemId);if(it){it.name=name;it.desc=(fd.get('desc')||'').toString().trim();it.price=Math.max(0,parseFloat(fd.get('price'))||0);it.avail=avail;it.total=total;it.img=UI.itemImg;toast(`Товар «${h(name)}» обновлён.`)}}
else{s.items.push({id:uid('i'),name,desc:(fd.get('desc')||'').toString().trim(),price:Math.max(0,parseFloat(fd.get('price'))||0),avail,total,icon:guessIcon(name),img:UI.itemImg});toast(`«${h(name)}» добавлен в пул лавки.`)}
closeModal();save();return}
if(form==='event'){const title=(fd.get('title')||'').toString().trim(),desc=(fd.get('desc')||'').toString().trim();if(!title)return;
const evId=(fd.get('evId')||'').toString();
if(evId){const ev=state.events.list.find(x=>x.id===evId);if(ev){ev.title=title;ev.desc=desc;ev.cat=fd.get('cat');toast(`Событие «${h(title)}» обновлено.`)}}
else{state.events.list.push({id:uid('e'),cat:fd.get('cat'),title,desc,img:UI.tmp.event||null});toast(`Событие «${h(title)}» добавлено в пул.`)}
UI.tmp.event=null;closeModal();save();return}
if(form==='quest'){const title=(fd.get('title')||'').toString().trim();if(!title)return;
const scope=fd.get('scope')||'common',charIds=fd.getAll('char').map(String);
if(scope==='personal'&&!charIds.length)return toast('Для личного квеста выберите хотя бы одного героя.');
const tasks=fd.getAll('task').map(t=>t.toString().trim()).filter(Boolean).map(text=>({id:uid('t'),text,state:'open'}));
const q={id:uid('q'),kind:fd.get('kind')||'side',scope,charIds:scope==='personal'?charIds:[],img:UI.tmp.quest||null,title,giver:(fd.get('giver')||'').toString().trim()||'Неизвестный заказчик',country:(fd.get('country')||'').toString().trim(),city:(fd.get('city')||'').toString().trim(),tasks,publicDesc:(fd.get('publicDesc')||'').toString().trim(),secretDesc:(fd.get('secretDesc')||'').toString().trim(),status:'active',issued:fd.get('issued')==='on',secretHidden:true};
state.quests.push(q);UI.questId=q.id;UI.tmp.quest=null;state.screen='quests';closeModal();toast(`Квест «${h(title)}» создан.`);save();return}
if(form==='faction'){const name=(fd.get('name')||'').toString().trim();if(!name)return;
const fac={id:uid('f'),name,img:UI.tmp.faction||null,known:fd.get('known')==='on',country:(fd.get('country')||'').toString().trim(),city:(fd.get('city')||'').toString().trim(),info:(fd.get('info')||'').toString().trim(),goals:(fd.get('goals')||'').toString().trim(),members:fd.getAll('member').map(String).map(npc=>({npc,open:false}))};
state.factions.push(fac);UI.facId=fac.id;UI.tmp.faction=null;closeModal();toast(`Фракция «${h(name)}» создана.`);save();return}
if(form==='pool'){const title=(fd.get('title')||'').toString().trim(),desc=(fd.get('desc')||'').toString().trim();if(!title)return;
if(UI.poolEdit){const p=state.void.pool.find(x=>x.id===UI.poolEdit);if(p){p.title=title;p.desc=desc}toast('Побочка обновлена.')}
else{state.void.pool.push({id:uid('v'),title,desc});toast(`Побочка «${h(title)}» добавлена в пул.`)}
UI.poolEdit=null;closeModal();save();return}
if(form==='buy'){const {shopId,itemId}=UI.buyItem||{};const s=shopById(shopId),it=s?.items.find(i=>i.id===itemId);if(!it)return;
const q=clamp(parseInt(f.querySelector('.stepper input').value)||1,1,it.avail);
const cost=Math.round(q*it.price*100);const c=myChar();
if(!spendCp(c,cost))return toast('Не хватает денег. Загляните в кошелёк.','danger');
it.avail-=q;c.inventory.push(`${it.name} × ${q}`);
closeModal();toast(`Куплено: ${h(it.name)} × ${q}. В инвентарь: «${h(it.name)} × ${q}».`);save();return}
if(form==='dice-manual'){const sides=parseInt($('#manualDie').value.replace('d',''),10),result=parseInt($('#manualResult').value,10);
if(!(result>=1&&result<=sides))return toast('Результат должен быть от 1 до '+sides+'.');
addDiceLog({sides,result,mod:0,total:result,label:$('#manualNote').value.trim(),kind:'irl'});
$('#manualResult').value='';$('#manualNote').value='';$('#manualResult').focus()}});
document.addEventListener('dragover',e=>{const dz=e.target.closest('#dropzone');if(dz){e.preventDefault();dz.classList.add('over')}});
document.addEventListener('dragleave',e=>{const dz=e.target.closest('#dropzone');if(dz)dz.classList.remove('over')});
document.addEventListener('drop',e=>{const dz=e.target.closest('#dropzone');if(dz){e.preventDefault();dz.classList.remove('over');
readImg(e.dataTransfer.files[0],img=>{UI.itemImg=img;const p=$('#dz-preview');if(p)p.innerHTML=`<img src="${img}" alt="">`;toast('Картинка загружена.')})}});
/* ================= кубы ================= */
function addDiceLog(entry){entry.time=Date.now();state.diceLog.unshift(entry);if(state.diceLog.length>100)state.diceLog.length=100;save();renderDiceLog()}
function renderDiceLog(){const list=$('#diceHistory');if(!list)return;
if(!state.diceLog.length){list.innerHTML='<div class="dice-empty">Пока нет бросков.</div>';return}
list.innerHTML=state.diceLog.map(r=>{const sign=r.mod>0?' + '+r.mod:r.mod<0?' − '+Math.abs(r.mod):'';
const time=new Date(r.time).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
return`<div class="dice-entry"><span class="dice-time">${time}</span><span class="dice-kind${r.kind==='irl'?' irl':''}">${r.kind==='irl'?'ИРЛ':'система'}</span><span>d${Number(r.sides)}${sign} → <b>${Number(r.total)}</b>${r.label?' · '+h(r.label):''}</span></div>`}).join('')}
function openDice(){openModal({title:'Кубы',size:640,
body:`<div style="display:flex;flex-direction:column;gap:14px">
<div><span class="dice-label">Бросить куб</span><div class="dice-buttons">${[4,6,8,10,12,20,100].map(s=>`<button type="button" data-act="dice-roll" data-sides="${s}">d${s}</button>`).join('')}</div><div class="dice-last" id="diceLast">—</div></div>
<div><span class="dice-label">Записать бросок с реального кубика</span>
<form class="dice-manual" data-form="dice-manual">
<label><span class="dice-label">Куб</span><select id="manualDie">${['d4','d6','d8','d10','d12','d20','d100'].map(d=>`<option ${d==='d20'?'selected':''}>${d}</option>`).join('')}</select></label>
<label><span class="dice-label">Результат</span><input id="manualResult" type="number" min="1" max="100" placeholder="1–20"></label>
<label><span class="dice-label">Подпись</span><input id="manualNote" placeholder="Например: Атлетика"></label>
<button class="tbtn" type="submit">Записать</button></form></div>
<div><div style="display:flex;align-items:center;justify-content:space-between"><span class="dice-label" style="margin:0">Журнал бросков</span><button class="tbtn sm" data-act="dice-clear">Очистить</button></div>
<div class="dice-log" id="diceHistory"></div></div></div>`});
renderDiceLog()}
function triggerEvent(catId){const pool=catId?state.events.list.filter(e=>e.cat===catId):state.events.list;
if(!pool.length)return toast(catId?'В этой категории пока нет событий.':'Пул событий пуст.');
const ev=pool[Math.floor(Math.random()*pool.length)];state.events.last={evId:ev.id,mode:catId?'cat':'random'};render();save();
const cat=state.events.cats.find(c=>c.id===ev.cat)||state.events.cats[0];
toast(`Выпало событие: «${h(ev.title)}» (${h(cat.name)})`)}
/* ================= клики ================= */
document.addEventListener('click',e=>{
const btn=e.target.closest('[data-act]');if(!btn)return;const act=btn.dataset.act;
if(Date.now()<UI.suppressClick&&(act==='tok'||act==='cell'))return;
switch(act){
case'entry-role':{UI.entryRole=btn.dataset.role;
$$('.entry-role').forEach(x=>x.classList.toggle('on',x.dataset.role===UI.entryRole));
const ch=$('#entryChars');if(ch)ch.style.display=UI.entryRole==='player'?'':'none';break}
case'session-exit':state.session=null;UI.mapEdit=false;render();window.scrollTo({top:0});save();toast('Вы вышли в зал комнат.');break;
case'session-switch':openEntry(state.activeRoom);break;
case'pnav':state.playerScreen=btn.dataset.screen;if(state.playerScreen==='combat')UI.selected=myTok()?.id||UI.selected;render();window.scrollTo({top:0});save();break;
case'nav':if(!inSession())break;state.screen=btn.dataset.screen;UI.mapEdit=false;render();window.scrollTo({top:0});save();break;
case'room-enter':openEntry(btn.dataset.id);break;
case'room-create':openRoomForm();break;
case'char-open':{const c=charById(btn.dataset.id);if(!c)break;openModal({title:'Лист персонажа — редактирование',size:940,body:sheetHTML(c),footer:`<span class="muted" style="font-size:10px">Все правки сохраняются сразу</span><button class="tbtn primary" data-act="modal-close">${ic('check')} Готово</button>`});recalcSheet($('#modal-root [data-sheet]'),c);break}
case'best-open':openBest(btn.dataset.id,false);break;
case'best-new':{const b={id:uid('b'),name:'Новая карточка',kind:'Существо',type:'Нежить',cr:'1',hpMax:10,hpCur:10,ac:12,speed:30,portrait:{icon:'ghost'},img:null,abilities:{str:10,dex:10,con:10,int:10,wis:10,cha:10},attacks:[{name:'Атака',bonus:'+3',dmg:'1d6+1'}],traits:[],fullDesc:'',publicDesc:''};
state.bestiary.push(b);save();openBest(b.id,true);toast('Карточка создана и открыта для редактирования.');break}
case'best-to-combat':{const b=bestById(btn.dataset.id);if(!b)break;closeModal();state.screen='combat';
addParticipant('best:'+b.id,rollDie(20)+mod(b.abilities.dex),b.hpCur,1,'',b.kind==='НПС'?'party':'foe');break}
case'batk-add':{const b=bestById(btn.dataset.id);b.attacks.push({name:'Атака',bonus:'+0',dmg:'1d6'});$('#batk-list').innerHTML=bestAtkRows(b);save();break}
case'batk-del':{const b=bestById(btn.dataset.id);b.attacks.splice(+btn.dataset.i,1);$('#batk-list').innerHTML=bestAtkRows(b);save();break}
case'btrait-add':{const b=bestById(btn.dataset.id);b.traits.push({n:'Способность',desc:'',cost:'',uses:0});$('#btrait-list').innerHTML=bestTraitRows(b);save();break}
case'btrait-del':{const b=bestById(btn.dataset.id);b.traits.splice(+btn.dataset.i,1);$('#btrait-list').innerHTML=bestTraitRows(b);save();break}
case'modal-close':closeModal();break;
case'death':{const c=charById(btn.dataset.id),k=btn.dataset.kind,i=+btn.dataset.i;c.deathS[k]=c.deathS[k]===i+1?i:i+1;
const row=btn.closest('.death-row');$$('.diamond',row).forEach((p,j)=>p.checked=j<c.deathS[k]);save();break}
case'atk-add':{const c=charById(btn.dataset.id);c.attacks.push({name:'Новая атака',bonus:'+0',dmg:'1d6',note:''});
const root=btn.closest('[data-sheet]');$('[data-atklist]',root).innerHTML=c.attacks.map((a,i)=>`<tr><td><input data-bind="chars.${c.id}.attacks.${i}.name" value="${h(a.name)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.bonus" value="${h(a.bonus)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.dmg" value="${h(a.dmg)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.note" value="${h(a.note||'')}"></td><td class="del"><button data-act="atk-del" data-id="${c.id}" data-i="${i}">×</button></td></tr>`).join('');save();break}
case'atk-del':{const c=charById(btn.dataset.id);c.attacks.splice(+btn.dataset.i,1);
const root=btn.closest('[data-sheet]');$('[data-atklist]',root).innerHTML=c.attacks.map((a,i)=>`<tr><td><input data-bind="chars.${c.id}.attacks.${i}.name" value="${h(a.name)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.bonus" value="${h(a.bonus)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.dmg" value="${h(a.dmg)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.note" value="${h(a.note||'')}"></td><td class="del"><button data-act="atk-del" data-id="${c.id}" data-i="${i}">×</button></td></tr>`).join('');save();break}
case'inv-del':{if(!isPlayer())break;const c=myChar();c.inventory.splice(+btn.dataset.i,1);render();save();toast('Предмет убран из инвентаря.');break}
case'roll-ab':{const c=charById(btn.dataset.char),a=AB.find(x=>x.id===btn.dataset.ab);const r=rollDie(20),m=mod(c.abilities[a.id])-(c.exh||0)*2;
addDiceLog({sides:20,result:r,mod:m,total:r+m,label:a.n,kind:'system'});toast('d20: '+r+' '+fm(m)+' = '+(r+m)+' · '+a.n);break}
case'shop-tpl':UI.shopTpl=btn.dataset.id;render();break;
case'item-add':openItemForm(UI.shopTpl,null);break;
case'item-edit':openItemForm(btn.dataset.shop,btn.dataset.id);break;
case'item-del':{const s=shopById(btn.dataset.shop),it=s?.items.find(i=>i.id===btn.dataset.id);if(!it)break;const row=$(`[data-row="${it.id}"]`);if(row)row.classList.add('removing');
setTimeout(()=>{s.items=s.items.filter(i=>i.id!==it.id);render();save()},240);toast(`«${h(it.name)}» удалён из пула.`,'danger');break}
case'buy-open':openBuy(btn.dataset.shop,btn.dataset.id);break;
case'step':{const wrap=btn.closest('.stepper'),inp=$('input',wrap);let v=(parseFloat(inp.value)||0)+(+btn.dataset.d);v=clamp(v,parseFloat(inp.min||'0'),parseFloat(inp.max||'999'));inp.value=v;
if(inp.dataset.bind)setBind(inp);else inp.dispatchEvent(new Event('input',{bubbles:true}));break}
case'ev-add':openEventForm(null);break;
case'ev-edit':openEventForm(btn.dataset.id);break;
case'ev-cat':triggerEvent(btn.dataset.id);break;
case'ev-random':triggerEvent(null);break;
case'q-select':UI.questId=btn.dataset.id;render();break;
case'q-add':openQuestForm();break;
case'qf-task-add':{const c=$('#qf-tasks');if(c)c.insertAdjacentHTML('beforeend',qfTaskRow());break}
case'qf-task-del':{const row=btn.closest('.qf-task'),c=$('#qf-tasks');if(c&&c.children.length>1)row.remove();else{const i=$('input',row);if(i)i.value=''}break}
case'q-char':{const q=questById(btn.dataset.id);if(!q)break;const cid=btn.dataset.char;
if(q.charIds.includes(cid)){if(q.charIds.length===1)return toast('Личный квест должен быть кому-то выдан.');q.charIds=q.charIds.filter(x=>x!==cid)}else q.charIds.push(cid);
render();save();break}
case'q-task':{const q=questById(btn.dataset.id);if(!q)break;const t=q.tasks.find(x=>x.id===btn.dataset.task);if(!t)break;t.state=t.state===btn.dataset.state?'open':btn.dataset.state;render();save();break}
case'q-task-add':{const q=questById(btn.dataset.id);if(!q)break;q.tasks.push({id:uid('t'),text:'Новое задание',state:'open'});render();save();break}
case'q-task-del':{const q=questById(btn.dataset.id);if(!q)break;q.tasks=q.tasks.filter(x=>x.id!==btn.dataset.task);render();save();break}
case'q-status':{const q=questById(btn.dataset.id);if(!q)break;const s=btn.dataset.status;q.status=q.status===s?'active':s;
toast(q.status==='active'?`Квест «${h(q.title)}» возвращён в работу.`:`Квест «${h(q.title)}»: ${qStat(q.status)[1].toLowerCase()}.`,q.status==='failed'?'danger':'');
render();refreshPlayerSide();save();break}
case'q-issue':{const q=questById(btn.dataset.id);if(!q)break;q.issued=!q.issued;
toast(q.issued?`Квест «${h(q.title)}» выдан игрокам.`:`Квест «${h(q.title)}» отозван — на его месте пустота.`);
if(state.screen==='quests')render();refreshPlayerSide();save();break}
case'q-del':{const q=questById(btn.dataset.id);if(!q)break;
if(btn.dataset.armed){const idx=state.quests.findIndex(x=>x.id===q.id);UI.deleted={q,idx};state.quests.splice(idx,1);
UI.questId=state.quests[Math.min(idx,state.quests.length-1)]?.id||null;render();refreshPlayerSide();save();
toast(`Квест «${h(q.title)}» удалён.`,'danger',{label:'Вернуть',act:'q-undo'})}
else{btn.dataset.armed='1';btn.classList.add('armed');btn.innerHTML='Точно?';
setTimeout(()=>{if(btn.isConnected){delete btn.dataset.armed;btn.classList.remove('armed');btn.innerHTML=ic('trash')+' Удалить квест'}},2600)}
break}
case'q-undo':{if(!UI.deleted)break;const{q,idx}=UI.deleted;state.quests.splice(Math.min(idx,state.quests.length),0,q);UI.questId=q.id;UI.deleted=null;render();refreshPlayerSide();save();toast(`Квест «${h(q.title)}» восстановлен.`);break}
case'prog-char':UI.progressChar=btn.dataset.id;render();break;
case'fac-select':UI.facId=btn.dataset.id;render();break;
case'fac-create':openFactionForm();break;
case'fac-add':{const f=facById(btn.dataset.fac);const sel=$('#facAddSel');if(!f||!sel||!sel.value)return;
if(!f.members.some(m=>m.npc===sel.value))f.members.push({npc:sel.value,open:false});
render();save();toast('НПС добавлен во фракцию (скрыт от игроков).');break}
case'fac-member-eye':{const f=facById(btn.dataset.fac);const m=f?.members.find(x=>x.npc===btn.dataset.npc);if(!m)break;m.open=!m.open;
render();save();toast(m.open?'НПС открыт игрокам во фракции.':'НПС скрыт от игроков.');break}
case'fac-member-del':{const f=facById(btn.dataset.fac);if(!f)break;f.members=f.members.filter(x=>x.npc!==btn.dataset.npc);render();save();toast('НПС убран из фракции.');break}
case'pf-select':UI.pFaction=btn.dataset.id;UI.pNpc=null;render();break;
case'pn-select':UI.pNpc=btn.dataset.id;render();break;
case'void-ent':UI.voidEnt=btn.dataset.id;render();break;
case'void-set':{const e=voidEnt(btn.dataset.ent);e.pct=+btn.dataset.v;render();save();break}
case'pool-add':openPoolForm(null);break;
case'pool-edit':openPoolForm(btn.dataset.id);break;
case'pool-del':{const id=btn.dataset.id;
if(btn.dataset.armed){state.void.pool=state.void.pool.filter(p=>p.id!==id);
Object.values(state.void.ent).forEach(en=>{if(Array.isArray(en.quests))en.quests=en.quests.filter(q=>q!==id)});
render();save();toast('Побочка удалена из пула.','danger')}
else{btn.dataset.armed='1';btn.classList.add('armed');btn.innerHTML='Точно?';
setTimeout(()=>{if(btn.isConnected){delete btn.dataset.armed;btn.classList.remove('armed');btn.innerHTML='×'}},2600)}
break}
case'dice-open':openDice();break;
case'dice-roll':{const sides=+btn.dataset.sides,result=rollDie(sides);const last=$('#diceLast');if(last)last.innerHTML='d'+sides+' → <b>'+result+'</b>';
addDiceLog({sides,result,mod:0,total:result,label:'',kind:'system'});break}
case'dice-clear':{state.diceLog=[];save();renderDiceLog();break}
case'scene-new':openSceneForm('new');break;
case'scene-rename':openSceneForm('rename');break;
case'scene-dup':{const s=state.combat;const c=JSON.parse(JSON.stringify(s));c.id=uid('sc');c.name=s.name+' (копия)';
c.tokens.forEach(t=>t.id=uid('k'));c.order=c.tokens.slice().sort((a,b)=>b.init-a.init).map(t=>t.id);c.turnIndex=0;c.started=false;c.over=null;
c.log=[{t:`Заготовка-копия сцены «${h(s.name)}».`,c:'lg-move'}];
state.scenes.push(c);switchScene(c.id);toast('Сцена продублирована как заготовка.');break}
case'scene-del':{if(state.scenes.length<2)return toast('Должна остаться хотя бы одна сцена.');
if(btn.dataset.armed){const id=state.activeScene;state.scenes=state.scenes.filter(s=>s.id!==id);
switchScene(state.scenes[0].id);toast('Сцена удалена.','danger')}
else{btn.dataset.armed='1';btn.classList.add('armed');btn.innerHTML='Точно?';
setTimeout(()=>{if(btn.isConnected){delete btn.dataset.armed;btn.classList.remove('armed');btn.innerHTML=ic('trash')}},2600)}
break}
case'combat-start':startCombat();break;
case'map-edit':UI.mapEdit=!UI.mapEdit;render();break;
case'map-brush':UI.mapBrush=btn.dataset.ch;$$('#screen .map-bar [data-act="map-brush"]').forEach(x=>x.classList.toggle('on',x.dataset.ch===UI.mapBrush));break;
case'map-resize':{const c=$('#mapCols'),r=$('#mapRows');if(c&&r)resizeMap(+c.value,+r.value);break}
case'map-border':{const m=M();for(let x=0;x<m.cols;x++){setCell(x,0,'#');setCell(x,m.rows-1,'#')}for(let y=0;y<m.rows;y++){setCell(0,y,'#');setCell(m.cols-1,y,'#')}relocateTokens();render();toast('Рамка стен построена.');save();break}
case'map-clear':{const m=M();for(let y=0;y<m.rows;y++)for(let x=0;x<m.cols;x++)setCell(x,y,'.');render();toast('Карта очищена.');save();break}
case'combat-add':openCombatAdd();break;
case'tok-sheet':{const t=tokById(btn.dataset.id);if(t)openTokenSheet(t);break}
case'tok-sync':{const t=tokById(btn.dataset.id);if(t)syncToken(t);break}
case'tok-del':{const id=btn.dataset.id;
if(btn.dataset.armed){removeToken(id)}
else{btn.dataset.armed='1';btn.classList.add('armed');btn.innerHTML='Точно удалить?';
setTimeout(()=>{if(btn.isConnected){delete btn.dataset.armed;btn.classList.remove('armed');btn.innerHTML=ic('trash')+' Удалить из сцены'}},2600)}
break}
case'turn-here':turnHere(btn.dataset.id);break;
case'tok':{const id=btn.dataset.id;
if(isPlayer()){const me=myTok(),t=tokById(id);
if(!me||!t)break;
if(t.id===me.id){selectToken(id);break}
const d=Math.max(Math.abs(t.x-me.x),Math.abs(t.y-me.y));
if(d>2){toast('Слишком далеко. Подойдите ближе, чтобы взаимодействовать.');break}
openInteract(id);break}
selectToken(id);break}
case'cell':{
if(!isPlayer()&&UI.mapEdit)return;
if(state.combat.over)break;
const mover=isPlayer()?curTok():tokById(UI.selected);
if(!mover||mover.hp<=0)break;
if(isPlayer()&&(!state.combat.started||mover.ref!=='char:'+myChar().id))break;
const x=+btn.dataset.x,y=+btn.dataset.y;
if(reachSet(mover).has(x+','+y)){UI.selected=mover.id;moveToken(mover,x,y);updTokens()}break}
case'attack':doAttack(+btn.dataset.i);break;
case'interact-attack':{const me=myTok(),t=tokById(btn.dataset.target);closeModal();performAttack(me,t,+btn.dataset.i);break}
case'interact-target':{UI.target=btn.dataset.target;closeModal();updPanel();toast('Цель выбрана.');break}
case'cast':castSpell(btn.dataset.lvl);break;
case'ability':doAbility(+btn.dataset.i);break;
case'pip':{if(isPlayer())break;const t=tokById(UI.selected);if(!t)break;t.act[btn.dataset.kind]=!t.act[btn.dataset.kind];updPanel();save();break}
case'res-reset':{const t=tokById(UI.selected);if(!t||!t.res[+btn.dataset.i])break;t.res[+btn.dataset.i].used=0;updPanel();save();break}
case'hp-apply':manualHp(btn.dataset.kind);break;
case'move-reset':{const t=tokById(btn.dataset.id||UI.selected);if(!t)break;t.moveUsed=0;updPanel();save();toast('Передвижение сброшено.');break}
case'end-turn':endTurn();break;
case'combat-reset':resetCombat();break;
}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(UI.mapEdit){UI.mapEdit=false;render()}else closeModal()}if(e.key==='Enter'&&e.target.matches('[role="button"][data-act]'))e.target.click()});
render();
/* ================= ПОДКЛЮЧЕНИЕ К БД (сервер :5000) ================= */
const SRV=(location.protocol==='http:'||location.protocol==='https:')?'':'http://localhost:5000';
const SRV_REV_KEY='dms-srv-rev';
const SYNC={rev:+(localStorage.getItem(SRV_REV_KEY)||0),dirty:false,pushing:false,online:false,poll:null,mode:null};
const NPC={camp:null,id:null};
const CAMP_NAME='DMS Web',STATE_NPC='dms-state';
const dbHint=t=>{const el=$('#saveHint');if(el)el.textContent=t};
function exportState(){const {session,combat,...rest}=state;return {...rest,session:null,combat:null}}
function save(){
  try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}
  SYNC.dirty=true;dbHint(SYNC.online?'Сохранение…':'Локально (офлайн)');
  clearTimeout(saveT);saveT=setTimeout(pushState,600);
}
function applyRemote(data){
  const keep={session:state.session,screen:state.screen,playerScreen:state.playerScreen,activeRoom:state.activeRoom};
  let p=JSON.parse(JSON.stringify(data));
  if(typeof repairState==='function'){p=repairState(p);if(!p)return false}
  else if(!p||!Array.isArray(p.chars)||!Array.isArray(p.scenes)||!p.scenes.length)return false;
  Object.assign(state,p);
  state.session=keep.session;state.screen=keep.screen;state.playerScreen=keep.playerScreen;
  if(state.rooms.some(r=>r.id===keep.activeRoom))state.activeRoom=keep.activeRoom;
  state.combat=state.scenes.find(s=>s.id===state.activeScene)||state.scenes[0];
  state.activeScene=state.combat.id;
  if(!tokById(UI.selected))UI.selected=state.combat.order[state.combat.turnIndex]||state.combat.tokens[0]?.id||null;
  if(UI.target&&!tokById(UI.target))UI.target=null;
  if(!charById(UI.voidEnt)&&!bestById(UI.voidEnt))UI.voidEnt=state.chars[0].id;
  if(UI.questId&&!questById(UI.questId))UI.questId=state.quests[0]?.id||null;
  if(UI.facId&&!facById(UI.facId))UI.facId=state.factions[0]?.id||null;
  if(typeof normalizeMap==='function')normalizeMap();
  render();return true;
}
async function npcEnsure(){
  const camps=await (await fetch(SRV+'/api/campaigns')).json();
  let c=camps.find(x=>x.name===CAMP_NAME);
  if(!c){
    const u=await (await fetch(SRV+'/api/dev/users?email=dms@web.local&displayName=DMS%20Web',{method:'POST'})).json();
    c=await (await fetch(SRV+'/api/campaigns',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:CAMP_NAME,dmId:u.id})})).json();
  }
  NPC.camp=c.id;
  const list=await (await fetch(SRV+`/api/campaigns/${c.id}/npcs?search=${STATE_NPC}`)).json();
  if(list.length){NPC.id=list[0].id;SYNC.rev=Math.max(SYNC.rev,list[0].version)}
}
async function pullRemote(){
  if(SYNC.mode==='state'){
    const r=await fetch(SRV+'/api/state/global');
    if(r.status===404)return null;if(!r.ok)throw 0;
    const j=await r.json();return {rev:j.rev,data:j.data};
  }
  if(!NPC.id)return null;
  const r=await fetch(SRV+`/api/npcs/${NPC.id}`);
  if(r.status===404){NPC.id=null;return null}
  if(!r.ok)throw 0;
  const j=await r.json();
  const data=j.statBlock&&typeof j.statBlock==='object'&&Object.keys(j.statBlock).length?j.statBlock:null;
  return {rev:j.version,data};
}
async function remoteRev(){
  if(SYNC.mode==='state'){const r=await fetch(SRV+'/api/state/global/rev');if(!r.ok)throw 0;return (await r.json()).rev}
  const r=await fetch(SRV+`/api/campaigns/${NPC.camp}/npcs?search=${STATE_NPC}`);
  if(!r.ok)throw 0;const l=await r.json();
  if(!l.length){NPC.id=null;return 0}
  NPC.id=l[0].id;return l[0].version;
}
async function pushState(){
  if(SYNC.pushing){clearTimeout(saveT);saveT=setTimeout(pushState,700);return}
  SYNC.pushing=true;
  const payload=exportState();
  try{
    if(SYNC.mode==='state'){
      const r=await fetch(SRV+'/api/state/global',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:payload})});
      if(!r.ok)throw 0;SYNC.rev=(await r.json()).rev;
    }else if(!NPC.id){
      const r=await fetch(SRV+`/api/campaigns/${NPC.camp}/npcs`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:STATE_NPC,hpMax:1,hpCurrent:1,ac:10,speed:0,statBlock:JSON.stringify(payload),
          dmNotes:'Служебная запись: состояние веб-приложения DMS. Не удалять.'})});
      if(!r.ok)throw 0;const j=await r.json();NPC.id=j.id;SYNC.rev=j.version;
    }else{
      const body=v=>JSON.stringify({statBlock:JSON.stringify(payload),expectedVersion:v});
      let r=await fetch(SRV+`/api/npcs/${NPC.id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:body(SYNC.rev)});
      if(r.status===409){const d=await pullRemote();if(d)SYNC.rev=d.rev;
        r=await fetch(SRV+`/api/npcs/${NPC.id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:body(SYNC.rev)})}
      if(!r.ok)throw 0;SYNC.rev=(await r.json()).version;
    }
    SYNC.dirty=false;SYNC.online=true;dbHint('БД ✓');
    try{localStorage.setItem(SRV_REV_KEY,SYNC.rev)}catch(e){}
  }catch(e){SYNC.online=false;dbHint('Офлайн · локально')}
  SYNC.pushing=false;
  if(SYNC.dirty){clearTimeout(saveT);saveT=setTimeout(pushState,700)}
}
async function dbDetect(){
  const r=await fetch(SRV+'/api/state/global');
  if(r.ok){SYNC.mode='state';const j=await r.json();return {rev:j.rev,data:j.data}}
  if(r.status===404&&(r.headers.get('content-type')||'').includes('json')){SYNC.mode='state';return null}
  SYNC.mode='npc';await npcEnsure();return await pullRemote();
}
async function dbTick(){
  if(SYNC.pushing)return;
  try{
    const rev=await remoteRev();SYNC.online=true;
    const busy=document.activeElement&&/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if(rev>SYNC.rev){
      if(SYNC.dirty||busy){if(SYNC.dirty)await pushState()}
      else{const doc=await pullRemote();
        if(doc&&doc.data&&doc.rev>SYNC.rev){applyRemote(doc.data);SYNC.rev=doc.rev;
          try{localStorage.setItem(SRV_REV_KEY,SYNC.rev)}catch(e){}}}
    }else if(SYNC.dirty){await pushState()}
    dbHint('БД ✓');
  }catch(e){SYNC.online=false;dbHint('Офлайн · локально')}
}
async function dbBoot(){
  try{
    const doc=await dbDetect();SYNC.online=true;
    if(doc&&doc.data&&(doc.rev>SYNC.rev||!localStorage.getItem(KEY))){
      applyRemote(doc.data);SYNC.rev=doc.rev;
      try{localStorage.setItem(SRV_REV_KEY,SYNC.rev)}catch(e){}
      dbHint('БД ✓');
    }else if(SYNC.dirty||!doc||!doc.data){await pushState()}
    else dbHint('БД ✓');
  }catch(e){SYNC.online=false;dbHint('Офлайн · локально')}
  clearInterval(SYNC.poll);
  SYNC.poll=setInterval(dbTick,2500);
}
dbBoot();
