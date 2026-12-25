import { createRoot } from 'react-dom/client'
import './fonts.css'
import './index.css'
import './board.css'
import Carousel from './Carousel'

createRoot(document.getElementById('root')!).render(<Carousel />)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
