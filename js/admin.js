'use strict';

const content = document.getElementById('admin-content');
const status = document.getElementById('admin-status');
let menuData = null;

const readOfficialData = () => fetch('data/menu.json')
    .then((response) => {
        if (!response.ok) throw new Error(`Falha ao carregar os dados oficiais: ${response.status}`);
        return response.json();
    });

const render = () => {
    content.innerHTML = '';

    menuData.categories.forEach((category, categoryIndex) => {
        const categoryBlock = document.createElement('section');
        categoryBlock.className = 'category-editor';
        categoryBlock.innerHTML = `<h2>${category.name}</h2>`;

        category.items.forEach((item, itemIndex) => {
            const row = document.createElement('div');
            row.className = 'item-editor';
            row.innerHTML = `
                <label>Nome
                    <input type="text" data-field="name" value="${item.name.replaceAll('"', '&quot;')}">
                </label>
                <label>Descrição
                    <input type="text" data-field="description" value="${(item.description || '').replaceAll('"', '&quot;')}">
                </label>
                <label>Preço
                    <input type="number" step="0.01" min="0" data-field="price" value="${item.price ?? ''}">
                </label>
                <label>Imagem
                    <input type="text" data-field="image" value="${item.image || ''}">
                </label>
            `;

            row.querySelectorAll('input').forEach((input) => {
                input.addEventListener('change', () => {
                    const field = input.dataset.field;
                    if (field === 'price') {
                        menuData.categories[categoryIndex].items[itemIndex].price =
                            input.value === '' ? null : Number(input.value);
                    } else {
                        menuData.categories[categoryIndex].items[itemIndex][field] =
                            input.value === '' ? null : input.value;
                    }
                });
            });

            categoryBlock.append(row);
        });

        content.append(categoryBlock);
    });
};

document.getElementById('save-data').addEventListener('click', () => {
    localStorage.setItem('taberna-praia-menu', JSON.stringify(menuData));
    status.textContent = 'Alterações salvas neste navegador.';
});

document.getElementById('reset-data').addEventListener('click', () => {
    localStorage.removeItem('taberna-praia-menu');
    readOfficialData()
        .then((data) => {
            menuData = data;
            render();
            status.textContent = 'Dados oficiais restaurados.';
        })
        .catch((error) => {
            status.textContent = error.message;
        });
});

document.getElementById('download-data').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(menuData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'menu.json';
    link.click();
    URL.revokeObjectURL(url);
});

const saved = localStorage.getItem('taberna-praia-menu');
if (saved) {
    menuData = JSON.parse(saved);
    render();
    status.textContent = 'Dados locais carregados.';
} else {
    readOfficialData()
        .then((data) => {
            menuData = data;
            render();
            status.textContent = 'Dados oficiais carregados.';
        })
        .catch((error) => {
            status.textContent = error.message;
        });
}
