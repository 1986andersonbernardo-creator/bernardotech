'use strict';

const leftMenu = document.getElementById('left-menu');
const rightMenu = document.getElementById('right-menu');
const dialog = document.getElementById('item-dialog');
const dialogContent = document.getElementById('dialog-content');

const formatPrice = (price) => {
    if (price === null || price === undefined || price === '') return '';
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(price);
};

const openItem = (category, item) => {
    dialogContent.innerHTML = `
        <p class="dialog-category">${category.name}</p>
        <h2 class="dialog-name">${item.name}</h2>
        ${item.description ? `<p class="dialog-description">${item.description}</p>` : ''}
        ${item.price !== null && item.price !== '' ? `<p class="item-price">${formatPrice(item.price)}</p>` : ''}
    `;
    if (typeof dialog.showModal === 'function') dialog.showModal();
};

const renderCategory = (category) => {
    const section = document.createElement('section');
    section.className = 'category-section';
    section.id = category.id;

    const ribbon = document.createElement('h2');
    ribbon.className = 'category-ribbon';
    ribbon.innerHTML = `<span>${category.ribbon || category.name}</span>`;

    const list = document.createElement('ul');
    list.className = 'menu-items';

    category.items.forEach((item) => {
        const li = document.createElement('li');
        li.className = 'menu-item';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'item-row';

        const copy = document.createElement('span');
        copy.className = 'item-copy';
        copy.innerHTML = `<span class="item-name">${item.name}</span>`;
        if (item.description) {
            copy.innerHTML += `<span class="item-description">${item.description}</span>`;
        }

        const price = document.createElement('span');
        price.className = `item-price${item.price === null || item.price === '' ? ' is-empty' : ''}`;
        price.textContent = formatPrice(item.price);

        button.append(copy, price);
        button.addEventListener('click', () => openItem(category, item));
        li.append(button);
        list.append(li);
    });

    section.append(ribbon, list);

    const featuredItem = category.items.find((item) => item.image);
    if (featuredItem?.image) {
        const image = document.createElement('img');
        image.className = `featured-image ${category.id === 'pratos-kids' ? 'kids' : ''} ${category.id === 'saladas' ? 'salads' : ''}`;
        image.src = featuredItem.image;
        image.alt = '';
        image.loading = 'lazy';
        section.append(image);
    }

    return section;
};

document.querySelector('.dialog-close')?.addEventListener('click', () => dialog.close());
dialog?.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
});
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && dialog?.open) dialog.close();
});

fetch('data/menu.json')
    .then((response) => {
        if (!response.ok) throw new Error(`Falha ao carregar o cardápio: ${response.status}`);
        return response.json();
    })
    .then((data) => {
        const saved = localStorage.getItem('taberna-praia-menu');
        const menu = saved ? JSON.parse(saved) : data;
        const leftIds = new Set(['entradas', 'petiscos-carne', 'petiscos-aves', 'petiscos-mar']);

        menu.categories.forEach((category) => {
            const section = renderCategory(category);
            if (leftIds.has(category.id)) leftMenu.append(section);
            else rightMenu.append(section);
        });
    })
    .catch((error) => {
        console.error(error);
        leftMenu.innerHTML = '<p>Não foi possível carregar o cardápio oficial.</p>';
    });
