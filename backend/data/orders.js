const generateOrders = (users, products) => {
  const john = users[1]._id
  const jane = users[2]._id

  const shippingAddress = (city) => ({
    address: '123 Main St',
    city,
    postalCode: '02101',
    country: 'USA',
  })

  const item = (product, qty) => ({
    name: product.name,
    qty,
    image: product.image,
    price: product.price,
    product: product._id,
  })

  const priced = (items, taxRate = 0.15, freeShippingOver = 100) => {
    const itemsPrice = Number(
      items.reduce((sum, i) => sum + i.price * i.qty, 0).toFixed(2)
    )
    const shippingPrice = itemsPrice > freeShippingOver ? 0 : 100
    const taxPrice = Number((taxRate * itemsPrice).toFixed(2))
    const totalPrice = Number(
      (itemsPrice + shippingPrice + taxPrice).toFixed(2)
    )
    return { taxPrice, shippingPrice, totalPrice }
  }

  const paymentResult = (email) => ({
    id: 'PAYID-' + Math.random().toString(36).slice(2, 12).toUpperCase(),
    status: 'COMPLETED',
    update_time: new Date().toISOString(),
    email_address: email,
  })

  const orders = [
    // 4 new (unpaid) orders — 2 PayPal, 2 Stripe
    {
      user: john,
      orderItems: [item(products[0], 1)],
      shippingAddress: shippingAddress('Boston'),
      paymentMethod: 'PayPal',
      ...priced([item(products[0], 1)]),
      isPaid: false,
      isDelivered: false,
    },
    {
      user: jane,
      orderItems: [item(products[1], 1)],
      shippingAddress: shippingAddress('Chicago'),
      paymentMethod: 'PayPal',
      ...priced([item(products[1], 1)]),
      isPaid: false,
      isDelivered: false,
    },
    {
      user: john,
      orderItems: [item(products[3], 1)],
      shippingAddress: shippingAddress('Seattle'),
      paymentMethod: 'Stripe',
      ...priced([item(products[3], 1)]),
      isPaid: false,
      isDelivered: false,
    },
    {
      user: jane,
      orderItems: [item(products[4], 2)],
      shippingAddress: shippingAddress('Austin'),
      paymentMethod: 'Stripe',
      ...priced([item(products[4], 2)]),
      isPaid: false,
      isDelivered: false,
    },

    // 2 paid, not delivered
    {
      user: john,
      orderItems: [item(products[2], 1)],
      shippingAddress: shippingAddress('Denver'),
      paymentMethod: 'PayPal',
      ...priced([item(products[2], 1)]),
      isPaid: true,
      paidAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      paymentResult: paymentResult('john@example.com'),
      isDelivered: false,
    },
    {
      user: jane,
      orderItems: [item(products[5], 3)],
      shippingAddress: shippingAddress('Miami'),
      paymentMethod: 'Stripe',
      ...priced([item(products[5], 3)]),
      isPaid: true,
      paidAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      paymentResult: paymentResult('jane@example.com'),
      isDelivered: false,
    },

    // 2 paid and delivered
    {
      user: john,
      orderItems: [item(products[0], 1), item(products[4], 1)],
      shippingAddress: shippingAddress('Portland'),
      paymentMethod: 'PayPal',
      ...priced([item(products[0], 1), item(products[4], 1)]),
      isPaid: true,
      paidAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      paymentResult: paymentResult('john@example.com'),
      isDelivered: true,
      deliveredAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000),
    },
    {
      user: jane,
      orderItems: [item(products[1], 1)],
      shippingAddress: shippingAddress('New York'),
      paymentMethod: 'Stripe',
      ...priced([item(products[1], 1)]),
      isPaid: true,
      paidAt: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000),
      paymentResult: paymentResult('jane@example.com'),
      isDelivered: true,
      deliveredAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    },
  ]

  return orders
}

export default generateOrders
