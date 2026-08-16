```mermaid
flowchart TB
    user(["Customer / Admin<br/>[Person]"])

    subgraph browser["Web Browser"]
        spa["React SPA<br/>[Container: React 16, Redux + thunk, react-router-dom 5, axios]<br/>frontend/src — product catalog, cart, checkout, admin screens"]
        ls[("localStorage<br/>[Container: Browser Web Storage]<br/>userInfo + JWT, cartItems, shippingAddress, paymentMethod")]
    end

    subgraph server["Node.js Server"]
        api["Express API<br/>[Container: Node.js ESM, Express 4, Mongoose 5, Multer, jsonwebtoken]<br/>backend/server.js — /api/products, /api/users, /api/orders, /api/upload, /api/config/paypal"]
        seeder["Seeder CLI<br/>[Container: Node script]<br/>backend/seeder.js — npm run data:import / data:destroy"]
        fs[("Upload Storage<br/>[Container: Local filesystem]<br/>uploads/ — product images written by Multer")]
    end

    mongo[("MongoDB<br/>[Container: MongoDB via MONGO_URI]<br/>users, products with embedded reviews, orders")]

    paypal["PayPal<br/>[External System]<br/>JS SDK + checkout buttons"]
    cdnjs["cdnjs Cloudflare CDN<br/>[External System]<br/>Font Awesome 5.14 stylesheet"]
    gfonts["Google Fonts<br/>[External System]<br/>Nunito Sans webfont"]

    user -->|"HTTP/HTTPS — browses catalog, places orders, administers products and users"| spa

    spa -->|"Web Storage API — persists login token, cart, shipping address and payment method across reloads; rehydrated into Redux on boot"| ls

    spa -->|"HTTP/JSON via axios, relative /api/* with Authorization: Bearer JWT; dev goes through CRA proxy to 127.0.0.1:5000 — reads and writes products, users, orders, login and registration"| api
    spa -->|"HTTP multipart/form-data POST /api/upload — admin uploads a product image"| api
    spa -->|"HTTP GET /api/config/paypal — fetches PAYPAL_CLIENT_ID to build the SDK script URL"| api
    spa -->|"HTTP PUT /api/orders/:id/pay — records the PayPal payment result returned by the SDK"| api
    spa -->|"HTTP GET /uploads/* — loads uploaded product images served by express.static"| api
    api -->|"HTTP — in NODE_ENV=production Express serves frontend/build and the index.html SPA fallback to the browser"| spa

    spa -->|"HTTPS — injects https://www.paypal.com/sdk/js?client-id=… and renders PayPalButton to authorize and capture the order payment"| paypal
    spa -->|"HTTPS — loads Font Awesome all.min.css for UI icons"| cdnjs
    spa -->|"HTTPS — @import from bootstrap.min.css loads the Nunito Sans font"| gfonts

    api -->|"MongoDB wire protocol via Mongoose — CRUD on users, products, reviews and orders"| mongo
    api -->|"Local file I/O via Multer diskStorage — writes jpg/jpeg/png product images and serves them back"| fs
    seeder -->|"MongoDB wire protocol via Mongoose — bulk imports or destroys sample users, products and orders"| mongo
```
