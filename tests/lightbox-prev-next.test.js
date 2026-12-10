const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'static', 'canvas.html'), 'utf8');
const canvasJs = fs.readFileSync(path.join(root, 'static', 'js', 'canvas.js'), 'utf8');

// 页面上有左右按钮和「第几张 / 共几张」，看大图和编辑图片的预览各一套
for(const id of ['outputNavPrev', 'outputNavNext', 'outputNavCounter', 'imageEditNavPrev', 'imageEditNavNext', 'imageEditNavCounter']){
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
}
assert.match(html, /id="outputLightboxShell"[^>]*tabindex="-1"/);

// 取出排序 / 选串的那一段代码，在假画布上跑
const start = canvasJs.indexOf('let outputLightboxNav = null;');
const end = canvasJs.indexOf('function syncOutputLightboxNav(');
assert.ok(start > 0 && end > start, 'navigation block not found');
const block = canvasJs.slice(start, end);

function makeContext(nodes, logs=[]){
    const sizes = {image:{w:300, h:450}};
    const ctx = {
        nodes,
        canvas:{logs},
        isMissingAssetUrl: url => String(url).includes('missing'),
        mediaKindForNode: n => n.mediaKind || (/\.mp4$/.test(n.url || '') ? 'video' : 'image'),
        mediaKindForOutputItem: item => {
            const url = typeof item === 'string' ? item : item?.url || '';
            if(item?.kind) return item.kind;
            if(/^failed:\/\//.test(url)) return 'error';
            return /\.mp4$/.test(url) ? 'video' : /\.mp3$/.test(url) ? 'audio' : 'image';
        },
        outputUrlValue: item => typeof item === 'string' ? item : item?.url || '',
        estimatedNodeRect: n => ({x:n.x, y:n.y, w:n.w || sizes.image.w, h:n.h || sizes.image.h}),
        nodeElementsById: () => new Map(),
        langIsEn: () => false,
    };
    vm.createContext(ctx);
    vm.runInContext(`${block}
this.api = {outputNavGroupNodes, outputNavLooseNodes, outputNavItems, outputNavContextFor, outputNavLocate};`, ctx);
    return ctx.api;
}
// vm 里造出来的数组和这里的不是同一个 Array，比较前用 Array.from 换成这边的
const img = (id, x, y, extra={}) => ({id, type:'image', url:`/assets/${id}.png`, x, y, ...extra});

// 1. 分组：按摆放位置（先上后下、同行从左到右），不按加进组的先后；只算图片和视频
{
    const nodes = [
        img('c', 680, 0), img('a', 0, 0), img('b', 340, 0),
        img('d', 0, 600), img('v', 340, 600, {url:'/assets/v.mp4'}),
        img('aud', 680, 600, {url:'/assets/a.mp3', mediaKind:'audio'}),
        img('gone', 680, 1200, {url:'/assets/missing.png'}),
        {id:'p', type:'prompt', x:1020, y:0},
        {id:'g', type:'group', items:['c', 'a', 'v', 'b', 'd', 'aud', 'gone', 'p']},
    ];
    const api = makeContext(nodes);
    assert.deepStrictEqual(Array.from(api.outputNavGroupNodes(nodes.find(n => n.id === 'g')), n => n.id), ['a', 'b', 'c', 'd', 'v']);
    const nav = api.outputNavContextFor('/assets/b.png', nodes.find(n => n.id === 'b'));
    assert.strictEqual(nav.scope, 'group');
    assert.strictEqual(nav.groupId, 'g');
}

// 2. 不在分组里的图：挨在一起的先走完一片，再到下一片；两片同一高度也不来回跳
{
    const nodes = [
        img('L2', 340, 0), img('R1', 5000, 0), img('L1', 0, 0), img('R2', 5340, 0),
        img('L3', 0, 600), img('R3', 5000, 600),
        img('inGroup', 340, 600),
        {id:'g', type:'group', items:['inGroup']},
    ];
    const api = makeContext(nodes);
    assert.deepStrictEqual(Array.from(api.outputNavLooseNodes(), n => n.id), ['L1', 'L2', 'L3', 'R1', 'R2', 'R3']);
    const nav = api.outputNavContextFor('/assets/L1.png', nodes.find(n => n.id === 'L1'));
    assert.strictEqual(nav.scope, 'loose');
}

// 3. 同一张图被复制成两个节点：按节点认当前是哪一张，不会卡在第一个
{
    const nodes = [img('x1', 0, 0, {url:'/assets/same.png'}), img('x2', 340, 0, {url:'/assets/same.png'}), img('y', 680, 0)];
    const api = makeContext(nodes);
    const nav = {scope:'loose', url:'/assets/same.png', nodeId:'x2', index:-1};
    const items = api.outputNavItems(nav);
    assert.strictEqual(api.outputNavLocate(nav, items), 1);
}

// 4. 生成结果节点：按格子顺序，视频也算，失败和缺文件的跳过
{
    const out = {id:'o', type:'output', images:['/output/1.png', {url:'/output/2.mp4'}, 'failed://x', {url:'/output/missing.png'}, {url:'/output/3.png'}]};
    const api = makeContext([out]);
    const nav = api.outputNavContextFor('/output/1.png', out);
    assert.strictEqual(nav.scope, 'output');
    assert.deepStrictEqual(Array.from(api.outputNavItems(nav), item => item.url), ['/output/1.png', '/output/2.mp4', '/output/3.png']);
}

console.log('lightbox prev/next tests passed');
