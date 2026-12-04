import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {beatDuration} from './cardiac-motion.js';
assert.ok(beatDuration('slow', 0) > beatDuration('sinus', 0));
assert.ok(beatDuration('fast', 0) < beatDuration('sinus', 0));
assert.notEqual(beatDuration('respiratory', 0), beatDuration('respiratory', 1));
assert.notEqual(beatDuration('fibrillation', 0), beatDuration('fibrillation', 1));
assert.equal(beatDuration('sinus', 0),1000);
assert.equal(beatDuration('sinus', 1),1000);
assert.equal(beatDuration('slow', 0, 35),60000/35);
assert.equal(beatDuration('fast', 0, 105),60000/105);
assert.equal(beatDuration('respiratory', 2),60000/85);
assert.equal(beatDuration('respiratory', 6),60000/60);
assert.equal(beatDuration('fibrillation', 3),60000/150);
const browser = await chromium.launch({channel:'chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({viewport:{width:1366,height:850}, reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror', e=>errors.push(String(e)));
  page.on('console', m=>{if(m.type()==='error') errors.push(m.text());});
  await page.goto(process.argv[2] ?? 'http://127.0.0.1:5173/');
  await page.locator('[data-ready=true]').waitFor();
  await page.screenshot({path:'heart-desktop.png'});
  const relaxed = await page.locator('canvas').screenshot();
  await page.getByRole('button',{name:'Выброс',exact:true}).click();
  await page.screenshot({path:'heart-contraction.png'});
  const contracted = await page.locator('canvas').screenshot();
  assert.notDeepEqual(relaxed, contracted, 'Whole-heart geometry should change during ejection');
  await page.getByRole('button',{name:'Наполнение',exact:true}).click();
  const stage = await page.locator('#stage').boundingBox();
  await page.mouse.click(stage.x+stage.width/2,stage.y+stage.height/2);
  await page.locator('#parts [aria-pressed=true]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#parts [aria-pressed=true]').count(),0);
  await page.getByRole('button',{name:'Полости',exact:true}).click();
  await page.locator('[data-part=left-ventricle]').click();
  await page.locator('#details h2').getByText('Полость левого желудочка').waitFor();
  await page.screenshot({path:'heart-detail.png'});
  await page.getByRole('button',{name:'Клапаны',exact:true}).click();
  await page.locator('[data-part=mitral]').click();
  await page.locator('#details h2').getByText('Митральный клапан').waitFor();
  await page.getByRole('button',{name:'Выброс',exact:true}).click();
  await page.getByText('Выброс · клапан закрыт',{exact:true}).waitFor();
  await page.locator('[data-part=aortic-valve]').click();
  await page.getByText('Выброс · клапан открыт',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Запустить цикл'}).click();
  const normal = page.locator('[data-rhythm=sinus]');
  const fast = page.locator('[data-rhythm=fast]');
  assert.equal(await normal.getAttribute('aria-pressed'),'true');
  await fast.focus();
  await page.keyboard.press('Space');
  assert.equal(await fast.getAttribute('aria-pressed'),'true');
  assert.equal(await normal.getAttribute('aria-pressed'),'false');
  assert.equal(await page.locator('#play').getAttribute('aria-pressed'),'true');
  await page.locator('#rate-value').getByText('120 уд/мин',{exact:true}).waitFor();
  const rate = page.locator('#rate');
  await rate.focus();
  await page.keyboard.press('Home');
  for (let i=0;i<4;i++) await page.keyboard.press('ArrowRight');
  await page.locator('#rate-value').getByText('105 уд/мин',{exact:true}).waitFor();
  assert.equal(await page.locator('#play').getAttribute('aria-pressed'),'true');
  await page.locator('#slow').click();
  assert.equal(await page.locator('#slow').getAttribute('aria-pressed'),'true');
  const phases = page.locator('#phases button');
  assert.equal(await page.locator('#phases button:disabled').count(), await phases.count());
  const frozen = await page.locator('#phases button[aria-pressed=true]').innerText();
  const stageLayout = () => page.locator('#stage').evaluate(element => [element.offsetWidth, element.offsetHeight, element.offsetLeft, element.offsetTop]);
  const frameBox = await stageLayout();
  const beatStart = await page.locator('canvas').screenshot();
  let changed = false;
  for (let i = 0; i < 5 && !changed; i++) {
    await page.waitForTimeout(350);
    changed = !(await page.locator('canvas').screenshot()).equals(beatStart);
  }
  assert.ok(changed, 'Anatomy should continue moving while the phase controls are locked');
  assert.equal(await page.locator('#phases button[aria-pressed=true]').innerText(), frozen);
  assert.deepEqual(await stageLayout(), frameBox);
  await page.getByRole('button',{name:'Пауза'}).click();
  assert.equal(await page.locator('#phases button:disabled').count(), 0);
  await page.getByRole('button',{name:'Выброс',exact:true}).click();
  await page.screenshot({path:'heart-valve.png'});
  await page.locator('[data-rhythm=fibrillation]').click();
  assert.equal(await page.locator('#rate-control').isVisible(),false);
  await page.getByRole('button',{name:'Наполнение',exact:true}).click();
  await page.locator('#phase-summary').getByText(/Согласованного сокращения предсердий нет/).waitFor();
  await page.locator('#routes [data-route-part=mitral]').click();
  await page.locator('#details h2').getByText('Митральный клапан').waitFor();
  assert.equal(await page.locator('#details [lang=la]').textContent(),'Valva mitralis');
  assert.equal(await page.locator('[data-mode=valves]').getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Общий вид'}).click();
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'heart-mobile.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.deepEqual(errors,[]);
  console.log('3D ready; canvas click, Escape, inner mode, valve mode, whole-heart contraction, reset and narrow layout passed.');
} finally { await browser.close(); }








