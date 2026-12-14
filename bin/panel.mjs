import { switchStatus, setEnabled } from '../src/switch.mjs';

try {
  const [action, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('开关命令不接受额外参数');
  let result;
  if (action === 'status') result = await switchStatus();
  else if (action === 'enable' || action === 'disable') result = await setEnabled(action === 'enable');
  else throw new Error('未知开关操作');
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  const message = error instanceof SyntaxError ? '本机配置 JSON 无效，请检查 moyu.config.json 的逗号和引号。' : error.message;
  process.stdout.write(`${JSON.stringify({ error: message })}\n`);
  process.exitCode = 1;
}
