import { app } from './http.ts'

const server = await app('workspaces')
const port = Number(process.env.PORT ?? 8771)
server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port + '/prolfqua'))
